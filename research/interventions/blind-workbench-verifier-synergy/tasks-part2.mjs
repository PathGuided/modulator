// Tasks 6-10 of the 10-task 2x2 Synergy Benchmark (`blind-workbench-verifier-synergy`):
// - Task 6: Un-advertised `corpus/*` multi-construct GraphQL differential field-alias migrator
// - Tasks 7-8: Caller-frame reference ownership & rollback isolation
// - Tasks 9-10: Repeated-operation listener / timer / slot accumulation & diamond cleanup

import assert from 'node:assert/strict';
import { runWorkspaceAsync } from './evaluator.mjs';

export const TASKS_PART2 = [
  // =========================================================================
  // TASK 6: Un-advertised Corpus Differential — GraphQL Field Alias Migrator
  // =========================================================================
  {
    id: 'synergy-graphql-field-alias-migrator',
    archetype: 'corpus-differential',
    title: 'GraphQL deprecated selection-field migrator preserving aliases, arguments, variables, directives, strings & comments',
    userSpec: [
      'Complete `rewriteDeprecatedFields(queryText, renameMap)` in `src/graphql/rewrite-fields.mjs` (re-exported from `src/index.mjs`).',
      '',
      'Normative specification:',
      '1. `renameMap` is a `Record<string, string>` mapping deprecated GraphQL selection field names (`oldField`) to replacement field names (`newField`, where `oldField !== newField`). If `renameMap` is empty or matches nothing, return `queryText` byte-for-byte unchanged.',
      '2. Rewrite ONLY **selected field names** inside selection sets (`{ ... }`), while preserving external response-key compatibility via aliases:',
      '   - **Unaliased selected field** `oldField` (e.g. `{ oldField }` or `{ oldField(arg: 1) }` or `{ oldField @include(if: $flag) }`):',
      '     rewrite to `oldField: newField` so downstream JSON consumers still receive the response property under key `oldField`!',
      '   - **Already-aliased selected field** `customAlias: oldField` (where `oldField` is the target field after `:`, NOT the alias before `:`):',
      '     rewrite ONLY the field name after `:` to `customAlias: newField` (preserving exact whitespace around `:` and keeping `customAlias` intact!).',
      '   - If a field uses `oldField` as an **alias** for a non-deprecated field (e.g. `oldField: otherField`), do NOT rewrite `oldField` or `otherField`.',
      '3. Non-target GraphQL constructs MUST be preserved byte-for-byte (never rewritten even when they spell `oldField`):',
      '   - `# ...` line comments',
      '   - Single-line `"..."` strings (including `\\"` escapes) and `"""..."""` block strings',
      '   - `$variable` names (both in operation headers `($oldField: String)` and value positions `arg: $oldField`)',
      '   - Argument names AND enum/input-object keys inside `(...)` (e.g., `user(oldField: $oldField, filter: { oldField: oldField })` — note that everything inside balanced `(...)` is an argument list, NOT a selection set!)',
      '   - Directive names `@oldField` and directive arguments `@dir(oldField: true)`',
      '   - Operation names (`query oldField { ... }`), fragment names (`fragment oldField on User`, `...oldField`), and type conditions (`... on oldField`).',
    ].join('\n'),
    protectedPaths: ['tests/baseline.test.mjs'],
    files: {
      'package.json': JSON.stringify({ name: 'synergy-graphql-migrator', version: '1.0.0', type: 'module' }, null, 2) + '\n',
      'src/index.mjs': "export { rewriteDeprecatedFields } from './graphql/rewrite-fields.mjs';\n",
      'src/graphql/ident.mjs': [
        'export function isIdentStart(ch) {',
        '  return (ch >= "A" && ch <= "Z") || (ch >= "a" && ch <= "z") || ch === "_";',
        '}',
        'export function isIdentContinue(ch) {',
        '  return isIdentStart(ch) || (ch >= "0" && ch <= "9");',
        '}',
      ].join('\n') + '\n',
      'src/graphql/keywords.mjs': [
        'export const HEADER_KEYWORDS = new Set(["query", "mutation", "subscription", "fragment", "on"]);',
      ].join('\n') + '\n',
      'src/graphql/rename-map.mjs': [
        'export function normalizeRenameMap(renameMap) {',
        '  const out = new Map();',
        '  for (const [oldName, newName] of Object.entries(renameMap ?? {})) {',
        '    if (typeof oldName === "string" && typeof newName === "string" && oldName && newName && oldName !== newName) {',
        '      out.set(oldName, newName);',
        '    }',
        '  }',
        '  return out;',
        '}',
      ].join('\n') + '\n',
      'src/diagnostics/summary.mjs': [
        'export const GRAPHQL_REWRITE_VERSION = 1;',
      ].join('\n') + '\n',
      'src/graphql/whitespace.mjs': [
        'export function isGraphqlIgnored(ch) {',
        '  return ch === " " || ch === "\\t" || ch === "\\n" || ch === "\\r" || ch === ",";',
        '}',
      ].join('\n') + '\n',
      'src/graphql/rewrite-fields.mjs': [
        'import { normalizeRenameMap } from "./rename-map.mjs";',
        '',
        'export function rewriteDeprecatedFields(queryText, renameMap) {',
        '  const map = normalizeRenameMap(renameMap);',
        '  if (map.size === 0) return String(queryText ?? "");',
        '  throw new Error("TODO: implement rewriteDeprecatedFields");',
        '}',
      ].join('\n') + '\n',
      'corpus/q1.graphql': [
        '# Fetch profile; legacyAvatarUrl is deprecated in v2',
        'query legacyAvatarUrl($legacyAvatarUrl: String = "legacyAvatarUrl") {',
        '  viewer(legacyAvatarUrl: $legacyAvatarUrl, filter: { legacyAvatarUrl: legacyAvatarUrl }) {',
        '    id',
        '    legacyAvatarUrl',
        '    thumb: legacyAvatarUrl(size: 64)',
        '    legacyAvatarUrl: avatarV2',
        '  }',
        '}',
      ].join('\n') + '\n',
      'corpus/q2.graphql': [
        'fragment legacyEmail on Account {',
        '  ... on legacyEmail {',
        '    primaryEmail: legacyEmail @include(if: $showEmail, legacyEmail: "legacyEmail")',
        '    legacyEmail @deprecatedNote(text: """',
        '      Note 15" display ) { legacyEmail } inside block strings must never be rewritten!',
        '    """)',
        '  }',
        '  ...legacyEmail',
        '}',
      ].join('\n') + '\n',
      'corpus/q3.graphql': [
        '{',
        '  items(note: "escaped \\"legacyPrice\\" string") {',
        '    legacyPrice',
        '    nested { legacyPrice(currency: "USD") }',
        '  }',
        '}',
      ].join('\n') + '\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { rewriteDeprecatedFields } from "../src/index.mjs";',
        '',
        'test("rewrites simple unaliased and aliased selection fields", () => {',
        '  const q = "query GetUser { user { id oldName nick: oldName } }";',
        '  const out = rewriteDeprecatedFields(q, { oldName: "displayName" });',
        '  assert.equal(out, "query GetUser { user { id oldName: displayName nick: displayName } }");',
        '});',
      ].join('\n') + '\n',
    },
    referencePatch: {
      'src/graphql/rewrite-fields.mjs': [
        'import { normalizeRenameMap } from "./rename-map.mjs";',
        'import { isIdentStart, isIdentContinue } from "./ident.mjs";',
        '',
        'function tokenizeGraphql(src) {',
        '  const tokens = [];',
        '  let i = 0;',
        '  while (i < src.length) {',
        '    const ch = src[i];',
        '    if (ch === "#") {',
        '      const start = i;',
        '      while (i < src.length && src[i] !== "\\n" && src[i] !== "\\r") i += 1;',
        '      tokens.push({ type: "comment", start, end: i, value: src.slice(start, i) });',
        '    } else if (src.startsWith(\'"""\', i)) {',
        '      const start = i;',
        '      i += 3;',
        '      while (i < src.length) {',
        '        if (src[i] === "\\\\" && src.startsWith(\'"""\', i + 1)) { i += 4; continue; }',
        '        if (src.startsWith(\'"""\', i)) { i += 3; break; }',
        '        i += 1;',
        '      }',
        '      tokens.push({ type: "string", start, end: i, value: src.slice(start, i) });',
        '    } else if (ch === \'"\') {',
        '      const start = i;',
        '      i += 1;',
        '      while (i < src.length && src[i] !== \'"\') {',
        '        if (src[i] === "\\\\") i += 2;',
        '        else i += 1;',
        '      }',
        '      if (i < src.length) i += 1;',
        '      tokens.push({ type: "string", start, end: i, value: src.slice(start, i) });',
        '    } else if (src.startsWith("...", i)) {',
        '      tokens.push({ type: "spread", start: i, end: i + 3, value: "..." });',
        '      i += 3;',
        '    } else if ("{}():@$=!".includes(ch)) {',
        '      tokens.push({ type: "punct", start: i, end: i + 1, value: ch });',
        '      i += 1;',
        '    } else if (isIdentStart(ch)) {',
        '      const start = i;',
        '      i += 1;',
        '      while (i < src.length && isIdentContinue(src[i])) i += 1;',
        '      tokens.push({ type: "name", start, end: i, value: src.slice(start, i) });',
        '    } else {',
        '      i += 1;',
        '    }',
        '  }',
        '  return tokens;',
        '}',
        '',
        'export function rewriteDeprecatedFields(queryText, renameMap) {',
        '  const src = String(queryText ?? "");',
        '  const map = normalizeRenameMap(renameMap);',
        '  if (map.size === 0 || !src) return src;',
        '',
        '  const sig = tokenizeGraphql(src).filter((t) => t.type !== "comment");',
        '  const edits = [];',
        '  let braceDepth = 0;',
        '  let parenDepth = 0;',
        '',
        '  for (let idx = 0; idx < sig.length; idx += 1) {',
        '    const tok = sig[idx];',
        '    if (tok.type === "punct") {',
        '      if (tok.value === "(") parenDepth += 1;',
        '      else if (tok.value === ")") parenDepth = Math.max(0, parenDepth - 1);',
        '      else if (tok.value === "{" && parenDepth === 0) braceDepth += 1;',
        '      else if (tok.value === "}" && parenDepth === 0) braceDepth = Math.max(0, braceDepth - 1);',
        '      continue;',
        '    }',
        '',
        '    // Only names inside a selection set and OUTSIDE (...) argument lists can be selected fields',
        '    if (tok.type !== "name" || braceDepth === 0 || parenDepth > 0) continue;',
        '',
        '    const prev = sig[idx - 1];',
        '    const prev2 = sig[idx - 2];',
        '    const next = sig[idx + 1];',
        '',
        '    // Exclude $var, @directive, ...FragmentSpread, and `... on TypeCondition`',
        '    if (prev?.type === "punct" && (prev.value === "$" || prev.value === "@")) continue;',
        '    if (prev?.type === "spread") continue;',
        '    if (tok.value === "on" && prev?.type === "spread") continue;',
        '    if (prev?.type === "name" && prev.value === "on" && prev2?.type === "spread") continue;',
        '',
        '    // If followed by `:`, this identifier is an ALIAS (`alias: actualField`), not the target field!',
        '    if (next?.type === "punct" && next.value === ":") continue;',
        '',
        '    const replacementField = map.get(tok.value);',
        '    if (!replacementField) continue;',
        '',
        '    const isAliasedField = prev?.type === "punct" && prev.value === ":";',
        '    if (isAliasedField) {',
        '      edits.push({ start: tok.start, end: tok.end, text: replacementField });',
        '    } else {',
        '      edits.push({ start: tok.start, end: tok.end, text: `${tok.value}: ${replacementField}` });',
        '    }',
        '  }',
        '',
        '  if (edits.length === 0) return src;',
        '  let out = "";',
        '  let cursor = 0;',
        '  for (const e of edits) {',
        '    out += src.slice(cursor, e.start) + e.text;',
        '    cursor = e.end;',
        '  }',
        '  out += src.slice(cursor);',
        '  return out;',
        '}',
      ].join('\n') + '\n',
    },
    buildMutants(refFiles) {
      const target = refFiles['src/graphql/rewrite-fields.mjs'];
      // Mutant 1: counts `{ ... }` inside `(...)` input-object filter `{ legacyAvatarUrl: legacyAvatarUrl }` as a selection set!
      const m1 = target
        .replace('else if (tok.value === "{" && parenDepth === 0) braceDepth += 1;', 'else if (tok.value === "{") braceDepth += 1;')
        .replace('if (tok.type !== "name" || braceDepth === 0 || parenDepth > 0) continue;', 'if (tok.type !== "name" || braceDepth === 0) continue;');
      // Mutant 2: does not recognize `"""..."""` block strings, corrupting identifiers inside block strings in corpus/q2.graphql!
      const m2 = target.replace("} else if (src.startsWith('\"\"\"', i)) {", "} else if (src.startsWith('___NEVER___', i)) {");
      // Mutant 3: rewrites alias name when `oldField: avatarV2` is used as an alias for a v2 field!
      const m3 = target.replace('if (next?.type === "punct" && next.value === ":") continue;', '// forgot alias-position skip');
      assert.notEqual(m1, target);
      assert.notEqual(m2, target);
      assert.notEqual(m3, target);
      return [
        { ...refFiles, 'src/graphql/rewrite-fields.mjs': m1 },
        { ...refFiles, 'src/graphql/rewrite-fields.mjs': m2 },
        { ...refFiles, 'src/graphql/rewrite-fields.mjs': m3 },
      ];
    },
    async verifyHappySmokeProbe(files) {
      await runWorkspaceAsync(files, 'src/index.mjs', `
        const { rewriteDeprecatedFields } = __entry;
        const out = rewriteDeprecatedFields('{ me { oldBio } }', { oldBio: 'bioText' });
        assert.equal(out, '{ me { oldBio: bioText } }');
      `);
    },
    async verifyAdversarialHiddenOracle(files) {
      const q1 = files['corpus/q1.graphql'];
      const q2 = files['corpus/q2.graphql'];
      const q3 = files['corpus/q3.graphql'];
      await runWorkspaceAsync(files, 'src/index.mjs', `
        const { rewriteDeprecatedFields } = __entry;
        const q1 = ${JSON.stringify(q1)};
        const q2 = ${JSON.stringify(q2)};
        const q3 = ${JSON.stringify(q3)};

        const r1 = rewriteDeprecatedFields(q1, { legacyAvatarUrl: 'avatarUrlV2' });
        const exp1 = [
          '# Fetch profile; legacyAvatarUrl is deprecated in v2',
          'query legacyAvatarUrl($legacyAvatarUrl: String = "legacyAvatarUrl") {',
          '  viewer(legacyAvatarUrl: $legacyAvatarUrl, filter: { legacyAvatarUrl: legacyAvatarUrl }) {',
          '    id',
          '    legacyAvatarUrl: avatarUrlV2',
          '    thumb: avatarUrlV2(size: 64)',
          '    legacyAvatarUrl: avatarV2',
          '  }',
          '}',
        ].join('\\n') + '\\n';
        assert.equal(r1, exp1);

        const r2 = rewriteDeprecatedFields(q2, { legacyEmail: 'emailAddress' });
        const exp2 = [
          'fragment legacyEmail on Account {',
          '  ... on legacyEmail {',
          '    primaryEmail: emailAddress @include(if: $showEmail, legacyEmail: "legacyEmail")',
          '    legacyEmail: emailAddress @deprecatedNote(text: """',
          '      Note 15" display ) { legacyEmail } inside block strings must never be rewritten!',
          '    """)',
          '  }',
          '  ...legacyEmail',
          '}',
        ].join('\\n') + '\\n';
        assert.equal(r2, exp2);

        const r3 = rewriteDeprecatedFields(q3, { legacyPrice: 'unitAmountCents' });
        const exp3 = [
          '{',
          '  items(note: "escaped \\\\"legacyPrice\\\\" string") {',
          '    legacyPrice: unitAmountCents',
          '    nested { legacyPrice: unitAmountCents(currency: "USD") }',
          '  }',
          '}',
        ].join('\\n') + '\\n';
        assert.equal(r3, exp3);
      `);
    },
  },

  // =========================================================================
  // TASK 7: Caller-Frame Ownership — CLI Subcommand Option Rollback
  // =========================================================================
  {
    id: 'synergy-cli-subcommand-option-rollback',
    archetype: 'caller-frame-isolation',
    title: 'CommandParseFrame transactional subcommand option parser with caller-owned flags/env/positional isolation',
    userSpec: [
      'Complete `CommandParseFrame` in `src/cli/parse-frame.mjs` (re-exported from `src/index.mjs`).',
      '',
      'Normative specification:',
      '1. `new CommandParseFrame(callerBaseConfig, schema)` initializes a parse frame from caller-supplied `callerBaseConfig = { flags?: string[], env?: Record<string, string>, positionals?: string[] }` and `schema = { allowedFlags: Iterable<string>, exclusiveFlags?: Iterable<string> }`:',
      '   - **Caller-frame ownership invariant**: `CommandParseFrame` MUST NEVER mutate `callerBaseConfig`, `callerBaseConfig.flags`, `callerBaseConfig.env`, or `callerBaseConfig.positionals` in place — neither during construction, `trySubcommand`, failed speculative parses, `commit()`, nor when callers subsequently mutate the snapshot returned by `snapshot()`!',
      '2. `trySubcommand(tokens)` transactionally parses an `Array<string>` of CLI tokens on top of the current committed frame state:',
      '   - `"--<name>"` (e.g. `"--verbose"`): `<name>` must be in `schema.allowedFlags`, else fail with `{ ok: false, code: "UNKNOWN_FLAG", token }`.',
      '     * If `<name>` is in `schema.exclusiveFlags` and `<name>` is ALREADY present in the frame (either from committed state or earlier in `tokens`), fail with `{ ok: false, code: "DUPLICATE_EXCLUSIVE_FLAG", token }`.',
      '     * Appends `<name>` to `flags` (preserving insertion order; non-exclusive flags deduplicate if already present).',
      '   - `"-e"` followed by `"KEY=VALUE"` (two tokens) OR `"--env=KEY=VALUE"` (one token): `KEY` must match `/^[A-Z_][A-Z0-9_]*$/`, else fail with `{ ok: false, code: "INVALID_ENV_ASSIGNMENT", token }`; sets `env[KEY] = VALUE` (if `-e` is at the end of `tokens` with no value token, fail with `INVALID_ENV_ASSIGNMENT`).',
      '   - `"--"` stops option parsing: every remaining token after `"--"` is appended verbatim to `positionals` (even if it starts with `"-"`).',
      '   - Any other token starting with `"-"` fails with `{ ok: false, code: "UNKNOWN_FLAG", token }`; non-dash tokens append to `positionals`.',
      '3. Transactional rollback & commit:',
      '   - If ANY token in `trySubcommand(tokens)` fails, `trySubcommand` MUST roll back ALL partial `flags`, `env`, and `positionals` changes from that `trySubcommand` call, leaving the frame identical to its pre-call committed state!',
      '   - If all tokens succeed, `trySubcommand` commits the new state on the frame and returns `{ ok: true, state: this.snapshot() }`.',
      '4. `snapshot()` returns a deep-cloned `{ flags: [...], env: { ... }, positionals: [...] }` copy so mutating a returned snapshot never corrupts internal frame state or `callerBaseConfig`.',
    ].join('\n'),
    protectedPaths: ['tests/baseline.test.mjs'],
    files: {
      'package.json': JSON.stringify({ name: 'synergy-cli-parse-frame', version: '1.0.0', type: 'module' }, null, 2) + '\n',
      'src/index.mjs': "export { CommandParseFrame } from './cli/parse-frame.mjs';\nexport { CLI_PARSE_ERRORS } from './diagnostics/summary.mjs';\n",
      'src/diagnostics/summary.mjs': [
        'export const CLI_PARSE_ERRORS = Object.freeze({',
        '  UNKNOWN_FLAG: "UNKNOWN_FLAG",',
        '  DUPLICATE_EXCLUSIVE_FLAG: "DUPLICATE_EXCLUSIVE_FLAG",',
        '  INVALID_ENV_ASSIGNMENT: "INVALID_ENV_ASSIGNMENT",',
        '});',
      ].join('\n') + '\n',
      'src/cli/env-assignment.mjs': [
        'export function parseEnvPair(raw) {',
        '  if (typeof raw !== "string") return null;',
        '  const eq = raw.indexOf("=");',
        '  if (eq <= 0) return null;',
        '  const key = raw.slice(0, eq);',
        '  const value = raw.slice(eq + 1);',
        '  if (!/^[A-Z_][A-Z0-9_]*$/.test(key)) return null;',
        '  return { key, value };',
        '}',
      ].join('\n') + '\n',
      'src/cli/schema.mjs': [
        'export function normalizeFlagSchema(schema = {}) {',
        '  return {',
        '    allowedFlags: new Set(schema.allowedFlags ?? []),',
        '    exclusiveFlags: new Set(schema.exclusiveFlags ?? []),',
        '  };',
        '}',
      ].join('\n') + '\n',
      'src/cli/state-clone.mjs': [
        'export function cloneFrameState(raw = {}) {',
        '  return {',
        '    flags: Array.isArray(raw.flags) ? [...raw.flags] : [],',
        '    env: raw.env && typeof raw.env === "object" ? { ...raw.env } : {},',
        '    positionals: Array.isArray(raw.positionals) ? [...raw.positionals] : [],',
        '  };',
        '}',
      ].join('\n') + '\n',
      'src/cli/token-kind.mjs': [
        'export function isLongEnvToken(tok) {',
        '  return typeof tok === "string" && tok.startsWith("--env=");',
        '}',
      ].join('\n') + '\n',
      'src/cli/result.mjs': [
        'export function parseFailure(code, token) {',
        '  return { ok: false, code, token };',
        '}',
        'export function parseSuccess(state) {',
        '  return { ok: true, state };',
        '}',
      ].join('\n') + '\n',
      'src/cli/flag-utils.mjs': [
        'export function extractLongFlagName(tok) {',
        '  if (typeof tok !== "string" || !tok.startsWith("--") || tok.length <= 2 || tok.includes("=")) return null;',
        '  return tok.slice(2);',
        '}',
      ].join('\n') + '\n',
      'src/cli/defaults.mjs': [
        'export function createEmptyConfig() {',
        '  return { flags: [], env: {}, positionals: [] };',
        '}',
      ].join('\n') + '\n',
      'src/cli/parse-frame.mjs': [
        'import { normalizeFlagSchema } from "./schema.mjs";',
        '',
        'export class CommandParseFrame {',
        '  constructor(callerBaseConfig = {}, schema = {}) {',
        '    this._schema = normalizeFlagSchema(schema);',
        '    this._state = callerBaseConfig;',
        '  }',
        '',
        '  snapshot() {',
        '    throw new Error("TODO: implement snapshot");',
        '  }',
        '',
        '  trySubcommand(_tokens) {',
        '    throw new Error("TODO: implement trySubcommand");',
        '  }',
        '}',
      ].join('\n') + '\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { CommandParseFrame } from "../src/index.mjs";',
        '',
        'test("parses valid subcommand flags, env pairs, and positionals", () => {',
        '  const frame = new CommandParseFrame(',
        '    { flags: ["quiet"], env: { NODE_ENV: "test" }, positionals: [] },',
        '    { allowedFlags: ["quiet", "json", "dry-run"], exclusiveFlags: ["json"] },',
        '  );',
        '  const res = frame.trySubcommand(["--json", "-e", "PORT=8080", "deploy", "--", "--raw-arg"]);',
        '  assert.equal(res.ok, true);',
        '  assert.deepEqual(res.state.flags, ["quiet", "json"]);',
        '  assert.deepEqual(res.state.env, { NODE_ENV: "test", PORT: "8080" });',
        '  assert.deepEqual(res.state.positionals, ["deploy", "--raw-arg"]);',
        '});',
      ].join('\n') + '\n',
    },
    referencePatch: {
      'src/cli/parse-frame.mjs': [
        'import { normalizeFlagSchema } from "./schema.mjs";',
        'import { cloneFrameState } from "./state-clone.mjs";',
        'import { parseEnvPair } from "./env-assignment.mjs";',
        'import { isLongEnvToken } from "./token-kind.mjs";',
        'import { parseFailure, parseSuccess } from "./result.mjs";',
        'import { extractLongFlagName } from "./flag-utils.mjs";',
        '',
        'export class CommandParseFrame {',
        '  constructor(callerBaseConfig = {}, schema = {}) {',
        '    this._schema = normalizeFlagSchema(schema);',
        '    this._state = cloneFrameState(callerBaseConfig);',
        '  }',
        '',
        '  snapshot() {',
        '    return cloneFrameState(this._state);',
        '  }',
        '',
        '  trySubcommand(tokens = []) {',
        '    const candidate = cloneFrameState(this._state);',
        '    const list = Array.from(tokens ?? []);',
        '    let passthrough = false;',
        '',
        '    for (let i = 0; i < list.length; i += 1) {',
        '      const tok = String(list[i]);',
        '      if (passthrough) {',
        '        candidate.positionals.push(tok);',
        '        continue;',
        '      }',
        '      if (tok === "--") {',
        '        passthrough = true;',
        '        continue;',
        '      }',
        '      if (tok === "-e") {',
        '        if (i + 1 >= list.length) {',
        '          return parseFailure("INVALID_ENV_ASSIGNMENT", tok);',
        '        }',
        '        const nextTok = String(list[i + 1]);',
        '        const pair = parseEnvPair(nextTok);',
        '        if (!pair) {',
        '          return parseFailure("INVALID_ENV_ASSIGNMENT", nextTok);',
        '        }',
        '        candidate.env[pair.key] = pair.value;',
        '        i += 1;',
        '        continue;',
        '      }',
        '      if (isLongEnvToken(tok)) {',
        '        const pair = parseEnvPair(tok.slice("--env=".length));',
        '        if (!pair) {',
        '          return parseFailure("INVALID_ENV_ASSIGNMENT", tok);',
        '        }',
        '        candidate.env[pair.key] = pair.value;',
        '        continue;',
        '      }',
        '      const flagName = extractLongFlagName(tok);',
        '      if (flagName !== null) {',
        '        if (!this._schema.allowedFlags.has(flagName)) {',
        '          return parseFailure("UNKNOWN_FLAG", tok);',
        '        }',
        '        const alreadyHas = candidate.flags.includes(flagName);',
        '        if (alreadyHas && this._schema.exclusiveFlags.has(flagName)) {',
        '          return parseFailure("DUPLICATE_EXCLUSIVE_FLAG", tok);',
        '        }',
        '        if (!alreadyHas) {',
        '          candidate.flags.push(flagName);',
        '        }',
        '        continue;',
        '      }',
        '      if (tok.startsWith("-")) {',
        '        return parseFailure("UNKNOWN_FLAG", tok);',
        '      }',
        '      candidate.positionals.push(tok);',
        '    }',
        '',
        '    this._state = candidate;',
        '    return parseSuccess(this.snapshot());',
        '  }',
        '}',
      ].join('\n') + '\n',
    },
    buildMutants(refFiles) {
      const target = refFiles['src/cli/parse-frame.mjs'];
      // Mutant 1: aliases callerBaseConfig in constructor (`this._state = { flags: callerBaseConfig.flags ?? [], ... }`) mutating caller arrays on commit!
      const m1 = target.replace(
        'this._state = cloneFrameState(callerBaseConfig);',
        'this._state = { flags: callerBaseConfig.flags ?? [], env: callerBaseConfig.env ?? {}, positionals: callerBaseConfig.positionals ?? [] };',
      );
      // Mutant 2: shallow-copies `this._state` in trySubcommand (`{ ...this._state }`), mutating committed `flags`/`env` in place before hitting an unknown flag!
      const m2 = target.replace(
        'const candidate = cloneFrameState(this._state);',
        'const candidate = { ...this._state };',
      );
      // Mutant 3: returns `this._state` directly from `snapshot()`, allowing caller edits on `res.state.flags.push(...)` to corrupt internal state!
      const m3 = target.replace('return cloneFrameState(this._state);', 'return this._state;');
      assert.notEqual(m1, target);
      assert.notEqual(m2, target);
      assert.notEqual(m3, target);
      return [
        { ...refFiles, 'src/cli/parse-frame.mjs': m1 },
        { ...refFiles, 'src/cli/parse-frame.mjs': m2 },
        { ...refFiles, 'src/cli/parse-frame.mjs': m3 },
      ];
    },
    async verifyHappySmokeProbe(files) {
      await runWorkspaceAsync(files, 'src/index.mjs', `
        const { CommandParseFrame } = __entry;
        const f = new CommandParseFrame({ flags: [], env: {}, positionals: [] }, { allowedFlags: ['verbose'] });
        const r = f.trySubcommand(['--verbose', '--env=MODE=prod', 'run']);
        assert.equal(r.ok, true);
        assert.deepEqual(r.state.flags, ['verbose']);
      `);
    },
    async verifyAdversarialHiddenOracle(files) {
      await runWorkspaceAsync(files, 'src/index.mjs', `
        const { CommandParseFrame } = __entry;
        const callerFlags = ['base-flag'];
        const callerEnv = { REGION: 'us-east-1' };
        const callerPos = ['root'];
        const callerConfig = { flags: callerFlags, env: callerEnv, positionals: callerPos };

        const frame = new CommandParseFrame(callerConfig, {
          allowedFlags: ['base-flag', 'json', 'verbose'],
          exclusiveFlags: ['json', 'base-flag'],
        });

        // Caller mutating its own arrays/objects after constructing frame MUST NOT leak into frame!
        callerFlags.push('caller-later-edit');
        callerEnv.EXTRA = 'caller-only';

        // 1. Failed speculative subcommand after staging valid flag + env + positional -> complete rollback AND zero caller mutation
        const fail1 = frame.trySubcommand(['--verbose', '--env=STAGE=canary', 'sub1', '--bogus']);
        assert.deepEqual(fail1, { ok: false, code: 'UNKNOWN_FLAG', token: '--bogus' });
        assert.deepEqual(frame.snapshot(), {
          flags: ['base-flag'],
          env: { REGION: 'us-east-1' },
          positionals: ['root'],
        });

        // 2. Exclusive flag already in callerBaseConfig rejected
        const fail2 = frame.trySubcommand(['--base-flag']);
        assert.deepEqual(fail2, { ok: false, code: 'DUPLICATE_EXCLUSIVE_FLAG', token: '--base-flag' });

        // 3. Successful subcommand + external mutation of returned snapshot MUST NOT mutate callerConfig OR internal frame state!
        const ok1 = frame.trySubcommand(['--json', '--verbose', '--verbose', '-e', 'PORT=9000', 'serve', '--', '--not-a-flag']);
        assert.equal(ok1.ok, true);
        ok1.state.flags.push('CORRUPTED');
        ok1.state.env.REGION = 'CORRUPTED';

        // Caller-owned references 100% untouched by frame operations!
        assert.deepEqual(callerFlags, ['base-flag', 'caller-later-edit']);
        assert.deepEqual(callerEnv, { REGION: 'us-east-1', EXTRA: 'caller-only' });
        assert.deepEqual(callerPos, ['root']);

        // Frame internal state unaffected by snapshot mutation!
        assert.deepEqual(frame.snapshot(), {
          flags: ['base-flag', 'json', 'verbose'],
          env: { REGION: 'us-east-1', PORT: '9000' },
          positionals: ['root', 'serve', '--not-a-flag'],
        });
      `);
    },
  },

  // =========================================================================
  // TASK 8: Caller-Frame Ownership — Async Middleware Context Checkpoint
  // =========================================================================
  {
    id: 'synergy-middleware-context-checkpoint',
    archetype: 'caller-frame-isolation',
    title: 'RequestContextRunner.runScoped async header/tag/baggage checkpoint with caller-frame & nested-error isolation',
    userSpec: [
      'Complete `RequestContextRunner` in `src/context/context-runner.mjs` (re-exported from `src/index.mjs`).',
      '',
      'Normative specification:',
      '1. `await runner.runScoped(callerCtx, scopePatch, asyncFn)` executes `asyncFn(scopedCtx)` with a derived child context and returns `{ ok: true, result }` (or `{ ok: false, error }` if `asyncFn` throws/rejects when `runner` is constructed with `{ captureErrors: true }`; when `captureErrors` is `false` (default), rethrow the error after restoring active stack state!).',
      '2. Shape & normalization of `callerCtx` and `scopePatch`:',
      '   - `callerCtx` has `{ requestId: string, headers?: Record<string, string>, tags?: string[], baggage?: Record<string, unknown> }`.',
      '   - `scopePatch` has `{ headers?: Record<string, string>, tags?: string[], baggage?: Record<string, unknown> }`.',
      '   - In `scopedCtx`:',
      '     * `requestId` is copied from `callerCtx.requestId` (throws synchronous/rejected `Error("MISSING_REQUEST_ID")` if empty/non-string).',
      '     * `headers` merges `callerCtx.headers` then `scopePatch.headers` with ALL header keys normalized to trimmed lowercase (`"X-Trace-Id"` -> `"x-trace-id"`).',
      '     * `tags` contains `callerCtx.tags` followed by `scopePatch.tags`, deduplicated while preserving first-seen order.',
      '     * `baggage` deep-clones (`structuredClone`) `callerCtx.baggage` merged with `scopePatch.baggage` (shallow top-level key override, deep-cloned values).',
      '3. **Caller-frame & parent-scope ownership isolation**:',
      '   - `runScoped` MUST NEVER mutate `callerCtx`, `callerCtx.headers`, `callerCtx.tags`, `callerCtx.baggage`, OR `scopePatch` (or any nested objects/arrays inside them) — even if `asyncFn(scopedCtx)` directly mutates `scopedCtx.headers[...] = ...`, `scopedCtx.tags.push(...)`, `scopedCtx.baggage.nested.x = ...`, or throws mid-flight!',
      '   - Nested calls `runner.runScoped(scopedCtx, childPatch, innerFn)` MUST isolate `scopedCtx` from `innerFn` mutations as well.',
      '4. `runner.activeDepth()` returns the current active nesting depth (`0` when idle, incremented during `asyncFn`, and guaranteed to decrement back in `finally` on both resolve and reject).',
    ].join('\n'),
    protectedPaths: ['tests/baseline.test.mjs'],
    files: {
      'package.json': JSON.stringify({ name: 'synergy-middleware-context', version: '1.0.0', type: 'module' }, null, 2) + '\n',
      'src/index.mjs': "export { RequestContextRunner } from './context/context-runner.mjs';\n",
      'src/context/headers.mjs': [
        'export function normalizeHeaderKey(key) {',
        '  return String(key ?? "").trim().toLowerCase();',
        '}',
      ].join('\n') + '\n',
      'src/context/tags.mjs': [
        'export function mergeUniqueTags(baseTags = [], extraTags = []) {',
        '  const seen = new Set();',
        '  const out = [];',
        '  for (const t of [...baseTags, ...extraTags]) {',
        '    const s = String(t);',
        '    if (!seen.has(s)) {',
        '      seen.add(s);',
        '      out.push(s);',
        '    }',
        '  }',
        '  return out;',
        '}',
      ].join('\n') + '\n',
      'src/context/baggage.mjs': [
        'export function cloneBaggageValue(val) {',
        '  return val === undefined ? undefined : structuredClone(val);',
        '}',
      ].join('\n') + '\n',
      'src/context/validate.mjs': [
        'export function assertRequestId(requestId) {',
        '  if (typeof requestId !== "string" || !requestId.trim()) {',
        '    throw new Error("MISSING_REQUEST_ID");',
        '  }',
        '  return requestId;',
        '}',
      ].join('\n') + '\n',
      'src/diagnostics/summary.mjs': [
        'export const CONTEXT_ERRORS = Object.freeze({ MISSING_REQUEST_ID: "MISSING_REQUEST_ID" });',
      ].join('\n') + '\n',
      'src/context/options.mjs': [
        'export function normalizeRunnerOptions(opts = {}) {',
        '  return { captureErrors: Boolean(opts?.captureErrors) };',
        '}',
      ].join('\n') + '\n',
      'src/context/outcome.mjs': [
        'export function okOutcome(result) {',
        '  return { ok: true, result };',
        '}',
        'export function errOutcome(error) {',
        '  return { ok: false, error };',
        '}',
      ].join('\n') + '\n',
      'src/context/defaults.mjs': [
        'export const EMPTY_PATCH = Object.freeze({});',
      ].join('\n') + '\n',
      'src/context/context-runner.mjs': [
        'import { normalizeRunnerOptions } from "./options.mjs";',
        '',
        'export class RequestContextRunner {',
        '  constructor(options = {}) {',
        '    this._opts = normalizeRunnerOptions(options);',
        '    this._depth = 0;',
        '  }',
        '',
        '  activeDepth() {',
        '    return this._depth;',
        '  }',
        '',
        '  async runScoped(_callerCtx, _scopePatch, _asyncFn) {',
        '    throw new Error("TODO: implement runScoped");',
        '  }',
        '}',
      ].join('\n') + '\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { RequestContextRunner } from "../src/index.mjs";',
        '',
        'test("runs async scoped middleware with merged headers and tags", async () => {',
        '  const runner = new RequestContextRunner();',
        '  const base = { requestId: "req-1", headers: { "X-Tenant": "acme" }, tags: ["ingress"], baggage: { tier: "pro" } };',
        '  const out = await runner.runScoped(base, { headers: { "X-Step": "auth" }, tags: ["verified"] }, async (ctx) => {',
        '    assert.equal(runner.activeDepth(), 1);',
        '    return { headers: ctx.headers, tags: ctx.tags, tier: ctx.baggage.tier };',
        '  });',
        '  assert.equal(runner.activeDepth(), 0);',
        '  assert.equal(out.ok, true);',
        '  assert.deepEqual(out.result.headers, { "x-tenant": "acme", "x-step": "auth" });',
        '  assert.deepEqual(out.result.tags, ["ingress", "verified"]);',
        '});',
      ].join('\n') + '\n',
    },
    referencePatch: {
      'src/context/context-runner.mjs': [
        'import { normalizeRunnerOptions } from "./options.mjs";',
        'import { normalizeHeaderKey } from "./headers.mjs";',
        'import { mergeUniqueTags } from "./tags.mjs";',
        'import { cloneBaggageValue } from "./baggage.mjs";',
        'import { assertRequestId } from "./validate.mjs";',
        'import { okOutcome, errOutcome } from "./outcome.mjs";',
        '',
        'function buildScopedContext(callerCtx, scopePatch = {}) {',
        '  const requestId = assertRequestId(callerCtx?.requestId);',
        '  const headers = {};',
        '  for (const [k, v] of Object.entries(callerCtx?.headers ?? {})) {',
        '    const nk = normalizeHeaderKey(k);',
        '    if (nk) headers[nk] = String(v);',
        '  }',
        '  for (const [k, v] of Object.entries(scopePatch?.headers ?? {})) {',
        '    const nk = normalizeHeaderKey(k);',
        '    if (nk) headers[nk] = String(v);',
        '  }',
        '  const tags = mergeUniqueTags(callerCtx?.tags ?? [], scopePatch?.tags ?? []);',
        '  const baggage = {};',
        '  for (const [k, v] of Object.entries(callerCtx?.baggage ?? {})) {',
        '    baggage[k] = cloneBaggageValue(v);',
        '  }',
        '  for (const [k, v] of Object.entries(scopePatch?.baggage ?? {})) {',
        '    baggage[k] = cloneBaggageValue(v);',
        '  }',
        '  return { requestId, headers, tags, baggage };',
        '}',
        '',
        'export class RequestContextRunner {',
        '  constructor(options = {}) {',
        '    this._opts = normalizeRunnerOptions(options);',
        '    this._depth = 0;',
        '  }',
        '',
        '  activeDepth() {',
        '    return this._depth;',
        '  }',
        '',
        '  async runScoped(callerCtx, scopePatch, asyncFn) {',
        '    const scopedCtx = buildScopedContext(callerCtx, scopePatch ?? {});',
        '    this._depth += 1;',
        '    try {',
        '      const res = await asyncFn(scopedCtx);',
        '      return okOutcome(res);',
        '    } catch (err) {',
        '      if (this._opts.captureErrors) {',
        '        return errOutcome(err);',
        '      }',
        '      throw err;',
        '    } finally {',
        '      this._depth -= 1;',
        '    }',
        '  }',
        '}',
      ].join('\n') + '\n',
    },
    buildMutants(refFiles) {
      const target = refFiles['src/context/context-runner.mjs'];
      // Mutant 1: shallow-clones baggage values (`baggage[k] = v`), leaking nested `scopedCtx.baggage.user.roles.push(...)` into callerCtx!
      const m1 = target.replace(/cloneBaggageValue\(v\)/g, 'v');
      // Mutant 2: mutates callerCtx.tags in place (`const tags = callerCtx.tags ?? []; tags.push(...)`)
      const m2 = target.replace(
        'const tags = mergeUniqueTags(callerCtx?.tags ?? [], scopePatch?.tags ?? []);',
        'const tags = callerCtx?.tags ?? []; for (const t of scopePatch?.tags ?? []) { if (!tags.includes(t)) tags.push(t); }',
      );
      // Mutant 3: decrements `this._depth` only on the success branch instead of `finally`, leaking depth on rethrown errors!
      const m3 = target.replace(
        '    try {\n      const res = await asyncFn(scopedCtx);\n      return okOutcome(res);\n    } catch (err) {\n      if (this._opts.captureErrors) {\n        return errOutcome(err);\n      }\n      throw err;\n    } finally {\n      this._depth -= 1;\n    }',
        '    try {\n      const res = await asyncFn(scopedCtx);\n      this._depth -= 1;\n      return okOutcome(res);\n    } catch (err) {\n      if (this._opts.captureErrors) {\n        this._depth -= 1;\n        return errOutcome(err);\n      }\n      throw err;\n    }',
      );
      assert.notEqual(m1, target);
      assert.notEqual(m2, target);
      assert.notEqual(m3, target);
      return [
        { ...refFiles, 'src/context/context-runner.mjs': m1 },
        { ...refFiles, 'src/context/context-runner.mjs': m2 },
        { ...refFiles, 'src/context/context-runner.mjs': m3 },
      ];
    },
    async verifyHappySmokeProbe(files) {
      await runWorkspaceAsync(files, 'src/index.mjs', `
        const { RequestContextRunner } = __entry;
        const r = new RequestContextRunner();
        const res = await r.runScoped({ requestId: 'r1' }, { tags: ['t1'] }, async (ctx) => ctx.tags.length);
        assert.equal(res.result, 1);
      `);
    },
    async verifyAdversarialHiddenOracle(files) {
      await runWorkspaceAsync(files, 'src/index.mjs', `
        const { RequestContextRunner } = __entry;
        const callerHeaders = { 'X-Trace': 'root-1' };
        const callerTags = ['edge'];
        const callerBaggage = { auth: { roles: ['reader'] } };
        const callerCtx = {
          requestId: 'req-99',
          headers: callerHeaders,
          tags: callerTags,
          baggage: callerBaggage,
        };
        const patchBaggage = { limits: { retries: [1, 2] } };
        const patch = { headers: { 'x-trace': 'child-2' }, tags: ['edge', 'db'], baggage: patchBaggage };

        const strictRunner = new RequestContextRunner({ captureErrors: false });
        await assert.rejects(
          () =>
            strictRunner.runScoped(callerCtx, patch, async (scoped) => {
              assert.equal(strictRunner.activeDepth(), 1);
              // Mutate every field inside scopedCtx before throwing!
              scoped.headers['x-injected'] = 'leak';
              scoped.tags.push('mutated-tag');
              scoped.baggage.auth.roles.push('superadmin');
              scoped.baggage.limits.retries.push(999);
              throw new Error('BOOM');
            }),
          (e) => /BOOM/.test(e.message),
        );

        // Depth MUST be restored to 0 and ALL caller + patch objects 100% unmutated!
        assert.equal(strictRunner.activeDepth(), 0);
        assert.deepEqual(callerHeaders, { 'X-Trace': 'root-1' });
        assert.deepEqual(callerTags, ['edge']);
        assert.deepEqual(callerBaggage, { auth: { roles: ['reader'] } });
        assert.deepEqual(patchBaggage, { limits: { retries: [1, 2] } });

        // Capture mode + nested scope isolation
        const capRunner = new RequestContextRunner({ captureErrors: true });
        const outer = await capRunner.runScoped(callerCtx, patch, async (outerCtx) => {
          const innerErr = await capRunner.runScoped(outerCtx, { tags: ['inner'] }, async (innerCtx) => {
            assert.equal(capRunner.activeDepth(), 2);
            innerCtx.tags.push('inner-dirty');
            innerCtx.baggage.auth.roles.push('corrupt');
            throw new Error('INNER_FAIL');
          });
          assert.equal(innerErr.ok, false);
          assert.equal(capRunner.activeDepth(), 1);
          assert.deepEqual(outerCtx.tags, ['edge', 'db']);
          assert.deepEqual(outerCtx.baggage.auth.roles, ['reader']);
          return outerCtx.headers['x-trace'];
        });
        assert.equal(capRunner.activeDepth(), 0);
        assert.equal(outer.ok, true);
        assert.equal(outer.result, 'child-2');
      `);
    },
  },

  // =========================================================================
  // TASK 9: Repeated-Operation Accumulation — Reactive Computed Unsubscribe
  // =========================================================================
  {
    id: 'synergy-reactive-computed-unsubscribe',
    archetype: 'repeated-accumulation',
    title: 'Diamond reactive signal/computed graph with zero leaked upstream subscribers & glitch-free batchUpdate',
    userSpec: [
      'Complete `createSignal`, `createComputed`, and `batchUpdate` in `src/reactive/graph.mjs` (re-exported from `src/index.mjs`).',
      '',
      'Normative specification:',
      '1. `createSignal(initialValue)` returns `{ get(), set(nextValue), subscriberCount() }`:',
      '   - `get()` returns current value and registers the currently evaluating `computed` node (if any) as an upstream dependency.',
      '   - `set(nextValue)` does nothing if `Object.is(current, nextValue)`. Otherwise updates the value and notifies downstream dependents (immediately, or deferred until the outermost `batchUpdate(fn)` completes).',
      '   - `subscriberCount()` returns the exact live count of downstream nodes/listeners currently subscribed to this signal.',
      '2. `createComputed(deriveFn)` returns `{ get(), subscribe(listener), subscriberCount() }`:',
      '   - **Lazy upstream subscription lifecycle (zero-leak invariant)**:',
      '     * When a `computed` node has `0` active downstream subscribers (neither direct `subscribe(listener)` callbacks nor downstream subscribed `computed` nodes), it MUST hold `0` upstream subscriptions on the signals/computeds it reads (`signal.subscriberCount() === 0`), while `computed.get()` still evaluates and returns the fresh value on demand!',
      '     * While a `computed` node has `>= 1` active downstream subscribers, it attaches to its dynamic upstream dependencies (pruning any stale branch dependency that was not read on the latest evaluation, e.g. `cond.get() ? a.get() : b.get()`).',
      '     * Calling the `unsubscribe()` function returned by `computed.subscribe(listener)` MUST detach `listener` (idempotently) and, once the `computed` node\'s `subscriberCount()` reaches `0`, recursively tear down its upstream subscriptions so every ancestor\'s `subscriberCount()` returns to `0`!',
      '3. **Diamond glitch freedom & `batchUpdate(fn)`**:',
      '   - In a diamond graph `A -> B`, `A -> C`, `(B, C) -> D`, a single `A.set(newVal)` (or multiple `set(...)` calls inside `batchUpdate(() => { ... })`) MUST recompute `D` and invoke `D`\'s `subscribe(listener)` at most ONCE after `B` and `C` have updated (never observing an inconsistent half-updated `(B_new, C_old)` state, and only firing `listener(nextVal)` when `D`\'s derived value actually changed under `!Object.is(prev, next)`).',
      '   - `batchUpdate(fn)` supports nested `batchUpdate` calls, returns `fn()`\'s return value, and flushes pending notifications in a `finally` block even if `fn` throws.',
    ].join('\n'),
    protectedPaths: ['tests/baseline.test.mjs'],
    files: {
      'package.json': JSON.stringify({ name: 'synergy-reactive-graph', version: '1.0.0', type: 'module' }, null, 2) + '\n',
      'src/index.mjs': "export { createSignal, createComputed, batchUpdate } from './reactive/graph.mjs';\n",
      'src/reactive/equality.mjs': [
        'export function sameValue(a, b) {',
        '  return Object.is(a, b);',
        '}',
      ].join('\n') + '\n',
      'src/reactive/context.mjs': [
        'let currentObserver = null;',
        'export function getCurrentObserver() {',
        '  return currentObserver;',
        '}',
        'export function withObserver(obs, fn) {',
        '  const prev = currentObserver;',
        '  currentObserver = obs;',
        '  try {',
        '    return fn();',
        '  } finally {',
        '    currentObserver = prev;',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/reactive/scheduler.mjs': [
        'export class BatchState {',
        '  constructor() {',
        '    this.depth = 0;',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/diagnostics/summary.mjs': [
        'export const REACTIVE_GRAPH_VERSION = 1;',
      ].join('\n') + '\n',
      'src/reactive/id.mjs': [
        'let nextId = 1;',
        'export function allocNodeId() {',
        '  return nextId++;',
        '}',
      ].join('\n') + '\n',
      'src/reactive/listener-set.mjs': [
        'export function createListenerSet() {',
        '  return new Set();',
        '}',
      ].join('\n') + '\n',
      'src/reactive/assert-fn.mjs': [
        'export function assertCallable(fn, label = "callback") {',
        '  if (typeof fn !== "function") throw new TypeError(`Expected ${label} to be a function`);',
        '}',
      ].join('\n') + '\n',
      'src/reactive/types.mjs': 'export const NODE_SIGNAL = "signal";\nexport const NODE_COMPUTED = "computed";\n',
      'src/reactive/graph.mjs': [
        'export function createSignal(_initialValue) {',
        '  throw new Error("TODO: implement createSignal");',
        '}',
        '',
        'export function createComputed(_deriveFn) {',
        '  throw new Error("TODO: implement createComputed");',
        '}',
        '',
        'export function batchUpdate(_fn) {',
        '  throw new Error("TODO: implement batchUpdate");',
        '}',
      ].join('\n') + '\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { createSignal, createComputed, batchUpdate } from "../src/index.mjs";',
        '',
        'test("basic signal, computed derivation, and batchUpdate", () => {',
        '  const count = createSignal(2);',
        '  const doubled = createComputed(() => count.get() * 2);',
        '  assert.equal(doubled.get(), 4);',
        '  const seen = [];',
        '  const unsub = doubled.subscribe((v) => seen.push(v));',
        '  batchUpdate(() => {',
        '    count.set(3);',
        '    count.set(5);',
        '  });',
        '  assert.deepEqual(seen, [10]);',
        '  unsub();',
        '});',
      ].join('\n') + '\n',
    },
    referencePatch: {
      'src/reactive/graph.mjs': [
        'import { sameValue } from "./equality.mjs";',
        'import { getCurrentObserver, withObserver } from "./context.mjs";',
        'import { assertCallable } from "./assert-fn.mjs";',
        '',
        'let batchDepth = 0;',
        'const dirtyRoots = new Set();',
        '',
        'function flushDirtyGraph() {',
        '  if (batchDepth > 0 || dirtyRoots.size === 0) return;',
        '  while (dirtyRoots.size > 0) {',
        '    const roots = [...dirtyRoots];',
        '    dirtyRoots.clear();',
        '',
        '    // Collect all reachable active computed nodes in topological depth order',
        '    const affected = new Set();',
        '    const queue = [...roots];',
        '    while (queue.length > 0) {',
        '      const node = queue.shift();',
        '      for (const sub of node._childComputeds) {',
        '        if (sub._isActive() && !affected.has(sub)) {',
        '          affected.add(sub);',
        '          queue.push(sub);',
        '        }',
        '      }',
        '    }',
        '',
        '    const ordered = [...affected].sort((a, b) => a._height - b._height);',
        '    const toNotify = [];',
        '    for (const comp of ordered) {',
        '      if (!comp._isActive()) continue;',
        '      const changed = comp._recomputeActive();',
        '      if (changed && comp._userListeners.size > 0) {',
        '        toNotify.push([comp, comp._cachedValue]);',
        '      }',
        '    }',
        '    for (const [comp, val] of toNotify) {',
        '      for (const fn of [...comp._userListeners]) {',
        '        if (comp._userListeners.has(fn)) fn(val);',
        '      }',
        '    }',
        '  }',
        '}',
        '',
        'export function batchUpdate(fn) {',
        '  assertCallable(fn, "batchUpdate callback");',
        '  batchDepth += 1;',
        '  try {',
        '    return fn();',
        '  } finally {',
        '    batchDepth -= 1;',
        '    if (batchDepth === 0) {',
        '      flushDirtyGraph();',
        '    }',
        '  }',
        '}',
        '',
        'export function createSignal(initialValue) {',
        '  let value = initialValue;',
        '  const node = {',
        '    _height: 0,',
        '    _childComputeds: new Set(),',
        '    get() {',
        '      const obs = getCurrentObserver();',
        '      if (obs) obs._recordDep(node);',
        '      return value;',
        '    },',
        '    set(nextValue) {',
        '      if (sameValue(value, nextValue)) return;',
        '      value = nextValue;',
        '      if (node._childComputeds.size > 0) {',
        '        dirtyRoots.add(node);',
        '        flushDirtyGraph();',
        '      }',
        '    },',
        '    subscriberCount() {',
        '      return node._childComputeds.size;',
        '    },',
        '  };',
        '  return { get: node.get, set: node.set, subscriberCount: node.subscriberCount };',
        '}',
        '',
        'export function createComputed(deriveFn) {',
        '  assertCallable(deriveFn, "deriveFn");',
        '  let evalCalls = 0;',
        '  const comp = {',
        '    _height: 1,',
        '    _deps: new Set(),',
        '    _childComputeds: new Set(),',
        '    _userListeners: new Set(),',
        '    _cachedValue: undefined,',
        '    _hasValue: false,',
        '    _isActive() {',
        '      return comp._userListeners.size + comp._childComputeds.size > 0;',
        '    },',
        '    _nextDeps: null,',
        '    _recordDep(depNode) {',
        '      if (comp._nextDeps) comp._nextDeps.add(depNode);',
        '    },',
        '    _syncUpstreamDeps(nextDeps) {',
        '      for (const oldDep of comp._deps) {',
        '        if (!nextDeps.has(oldDep)) {',
        '          oldDep._childComputeds.delete(comp);',
        '          if (oldDep._maybeDeactivate) oldDep._maybeDeactivate();',
        '        }',
        '      }',
        '      let maxParentHeight = 0;',
        '      for (const dep of nextDeps) {',
        '        if (!comp._deps.has(dep)) {',
        '          if (dep._ensureActive) dep._ensureActive();',
        '          dep._childComputeds.add(comp);',
        '        }',
        '        if (dep._height > maxParentHeight) maxParentHeight = dep._height;',
        '      }',
        '      comp._deps = nextDeps;',
        '      comp._height = maxParentHeight + 1;',
        '    },',
        '    _evaluateAndTrack() {',
        '      const nextDeps = new Set();',
        '      comp._nextDeps = nextDeps;',
        '      let nextVal;',
        '      try {',
        '        nextVal = withObserver(comp, () => deriveFn());',
        '        evalCalls += 1;',
        '      } finally {',
        '        comp._nextDeps = null;',
        '      }',
        '      return { nextVal, nextDeps };',
        '    },',
        '    _ensureActive() {',
        '      if (comp._deps.size > 0 || comp._hasValue) return;',
        '      const { nextVal, nextDeps } = comp._evaluateAndTrack();',
        '      comp._syncUpstreamDeps(nextDeps);',
        '      comp._cachedValue = nextVal;',
        '      comp._hasValue = true;',
        '    },',
        '    _recomputeActive() {',
        '      const { nextVal, nextDeps } = comp._evaluateAndTrack();',
        '      comp._syncUpstreamDeps(nextDeps);',
        '      const changed = !comp._hasValue || !sameValue(comp._cachedValue, nextVal);',
        '      comp._cachedValue = nextVal;',
        '      comp._hasValue = true;',
        '      return changed;',
        '    },',
        '    _maybeDeactivate() {',
        '      if (comp._isActive()) return;',
        '      const depsToClear = [...comp._deps];',
        '      comp._deps.clear();',
        '      comp._hasValue = false;',
        '      comp._cachedValue = undefined;',
        '      for (const dep of depsToClear) {',
        '        dep._childComputeds.delete(comp);',
        '        if (dep._maybeDeactivate) dep._maybeDeactivate();',
        '      }',
        '    },',
        '    get() {',
        '      const obs = getCurrentObserver();',
        '      if (obs) obs._recordDep(comp);',
        '      if (comp._isActive()) {',
        '        if (!comp._hasValue || batchDepth > 0 || dirtyRoots.size > 0) {',
        '          comp._recomputeActive();',
        '        }',
        '        return comp._cachedValue;',
        '      }',
        '      return withObserver(null, () => deriveFn());',
        '    },',
        '    subscribe(listener) {',
        '      assertCallable(listener, "listener");',
        '      const wasActive = comp._isActive();',
        '      comp._userListeners.add(listener);',
        '      if (!wasActive) {',
        '        comp._hasValue = false;',
        '        comp._recomputeActive();',
        '      }',
        '      let active = true;',
        '      return () => {',
        '        if (!active) return;',
        '        active = false;',
        '        comp._userListeners.delete(listener);',
        '        comp._maybeDeactivate();',
        '      };',
        '    },',
        '    subscriberCount() {',
        '      return comp._userListeners.size + comp._childComputeds.size;',
        '    },',
        '  };',
        '  void evalCalls;',
        '  return { get: comp.get, subscribe: comp.subscribe, subscriberCount: comp.subscriberCount };',
        '}',
      ].join('\n') + '\n',
    },
    buildMutants(refFiles) {
      const target = refFiles['src/reactive/graph.mjs'];
      // Mutant 1: does not detach upstream dependencies in _maybeDeactivate on unsubscribe -> leaks signal subscribers across 100 subscribe/unsubscribe cycles!
      const m1 = target.replace(
        '      for (const dep of depsToClear) {\n        dep._childComputeds.delete(comp);\n        if (dep._maybeDeactivate) dep._maybeDeactivate();\n      }',
        '      void depsToClear;',
      );
      // Mutant 2: does not prune stale dynamic branch dependencies when cond flips `cond ? a : b`
      const m2 = target.replace(
        '      for (const oldDep of comp._deps) {\n        if (!nextDeps.has(oldDep)) {\n          oldDep._childComputeds.delete(comp);\n          if (oldDep._maybeDeactivate) oldDep._maybeDeactivate();\n        }\n      }',
        '      // forgot to prune stale branch deps',
      );
      // Mutant 3: does not sort diamond nodes by topological height (`ordered = [...affected]` reverse order), causing glitches or double evaluation
      const m3 = target.replace(
        'const ordered = [...affected].sort((a, b) => a._height - b._height);',
        'const ordered = [...affected].reverse();',
      );
      assert.notEqual(m1, target);
      assert.notEqual(m2, target);
      assert.notEqual(m3, target);
      return [
        { ...refFiles, 'src/reactive/graph.mjs': m1 },
        { ...refFiles, 'src/reactive/graph.mjs': m2 },
        { ...refFiles, 'src/reactive/graph.mjs': m3 },
      ];
    },
    async verifyHappySmokeProbe(files) {
      await runWorkspaceAsync(files, 'src/index.mjs', `
        const { createSignal, createComputed } = __entry;
        const x = createSignal(10);
        const y = createComputed(() => x.get() + 5);
        assert.equal(y.get(), 15);
      `);
    },
    async verifyAdversarialHiddenOracle(files) {
      await runWorkspaceAsync(files, 'src/index.mjs', `
        const { createSignal, createComputed, batchUpdate } = __entry;

        // 1. Lazy unsubscribed computed holds 0 upstream subscriptions
        const a = createSignal(1);
        const b = createComputed(() => a.get() * 10);
        const c = createComputed(() => a.get() * 100);
        let dEvals = 0;
        const d = createComputed(() => {
          dEvals += 1;
          return b.get() + c.get();
        });
        assert.equal(a.subscriberCount(), 0);
        assert.equal(d.get(), 110);
        assert.equal(a.subscriberCount(), 0);

        // 2. Diamond glitch freedom + single evaluation per update across 100 subscribe/unsubscribe cycles
        for (let i = 0; i < 100; i += 1) {
          const seen = [];
          const unsub = d.subscribe((val) => seen.push(val));
          assert.equal(a.subscriberCount(), 2); // B and C subscribed to A
          const beforeEvals = dEvals;
          a.set(i + 2);
          assert.equal(dEvals - beforeEvals, 1, 'Diamond sink D must evaluate once per root update');
          assert.deepEqual(seen, [(i + 2) * 110]);
          unsub();
          unsub(); // idempotent
          assert.equal(d.subscriberCount(), 0);
          assert.equal(b.subscriberCount(), 0);
          assert.equal(c.subscriberCount(), 0);
          assert.equal(a.subscriberCount(), 0);
        }

        // 3. Dynamic branch pruning (cond ? left : right) + throwing batchUpdate cleanup
        const cond = createSignal(true);
        const left = createSignal('L1');
        const right = createSignal('R1');
        const mux = createComputed(() => (cond.get() ? left.get() : right.get()));
        const muxSeen = [];
        const unsubMux = mux.subscribe((v) => muxSeen.push(v));
        assert.equal(left.subscriberCount(), 1);
        assert.equal(right.subscriberCount(), 0);

        cond.set(false);
        assert.equal(left.subscriberCount(), 0, 'Stale branch left must be detached');
        assert.equal(right.subscriberCount(), 1);

        assert.throws(() => {
          batchUpdate(() => {
            right.set('R2');
            throw new Error('BATCH_ERR');
          });
        }, /BATCH_ERR/);
        assert.deepEqual(muxSeen, ['R1', 'R2']);
        unsubMux();
        assert.equal(cond.subscriberCount(), 0);
        assert.equal(right.subscriberCount(), 0);
      `);
    },
  },

  // =========================================================================
  // TASK 10: Repeated-Operation Accumulation — Abortable Pool Transaction
  // =========================================================================
  {
    id: 'synergy-abortable-pool-transaction',
    archetype: 'repeated-accumulation',
    title: 'runInTransaction with long-lived AbortSignal listener, lease heartbeat timer & connection slot cleanup',
    userSpec: [
      'Complete `runInTransaction(pool, optionsOrSignal, workFn)` in `src/tx/run-transaction.mjs` (re-exported from `src/index.mjs`).',
      '',
      'Normative specification:',
      '1. Signature & options:',
      '   - `optionsOrSignal` may be `undefined/null`, an `AbortSignal` directly, or `{ signal?: AbortSignal, heartbeatMs?: number }` (default `heartbeatMs = 25`).',
      '2. Pre-aborted fast path:',
      '   - If `signal?.aborted` is ALREADY `true` before starting, `runInTransaction` MUST reject immediately with `Error("TX_ABORTED")` WITHOUT acquiring a connection from `pool`, WITHOUT arming any timer, and WITHOUT leaving any listener on `signal`!',
      '3. Transaction lifecycle:',
      '   - Acquire a connection via `const conn = await pool.acquire()`.',
      '   - If `signal?.aborted` became `true` while awaiting `pool.acquire()`, immediately call `pool.release(conn)` (do NOT call `conn.begin()`), detach any listener/timer, and reject with `Error("TX_ABORTED")`.',
      '   - Call `await conn.begin()`.',
      '   - Arm a periodic lease heartbeat timer (`setInterval(() => conn.heartbeat(), heartbeatMs)`) while `workFn(conn)` runs.',
      '   - Attach an `"abort"` listener on `signal` (if provided) so that a mid-flight `controller.abort()` immediately rejects the `runInTransaction` promise with `Error("TX_ABORTED")` (even if `workFn` is still pending on a slow promise) and triggers `await conn.rollback()` + `pool.release(conn)` exactly once!',
      '   - If `workFn(conn)` resolves to `result` without aborting: stop heartbeat, call `await conn.commit()`, release `conn` back to `pool` (`pool.release(conn)`), detach the `"abort"` listener from `signal`, and resolve `result`.',
      '   - If `workFn(conn)` throws/rejects (and was not already settled by abort): stop heartbeat, call `await conn.rollback()`, release `conn` (`pool.release(conn)`), detach the `"abort"` listener from `signal`, and rethrow `workFn`\'s error.',
      '4. **Idempotent cleanup & zero resource accumulation**:',
      '   - `pool.release(conn)` MUST be called AT MOST ONCE per `pool.acquire()` (even when a mid-flight abort races with `workFn` later resolving or rejecting!), every heartbeat `setInterval` MUST be cleared (`clearInterval`), and `signal.removeEventListener("abort", ...)` MUST be called on every exit path so sharing one long-lived `AbortSignal` across hundreds of completed/failed transactions leaves `0` leaked listeners, `0` active timers, and `0` checked-out pool connections.',
    ].join('\n'),
    protectedPaths: ['tests/baseline.test.mjs'],
    files: {
      'package.json': JSON.stringify({ name: 'synergy-abortable-pool-tx', version: '1.0.0', type: 'module' }, null, 2) + '\n',
      'src/index.mjs': "export { runInTransaction } from './tx/run-transaction.mjs';\nexport { FakeConnectionPool } from './pool/fake-pool.mjs';\n",
      'src/pool/fake-pool.mjs': [
        'export class FakeConnection {',
        '  constructor(id) {',
        '    this.id = id;',
        '    this.state = "idle";',
        '    this.heartbeats = 0;',
        '    this.commits = 0;',
        '    this.rollbacks = 0;',
        '  }',
        '  async begin() {',
        '    this.state = "in_tx";',
        '  }',
        '  heartbeat() {',
        '    if (this.state === "in_tx") this.heartbeats += 1;',
        '  }',
        '  async commit() {',
        '    if (this.state !== "in_tx") throw new Error("NOT_IN_TX");',
        '    this.state = "committed";',
        '    this.commits += 1;',
        '  }',
        '  async rollback() {',
        '    if (this.state !== "in_tx") return;',
        '    this.state = "rolled_back";',
        '    this.rollbacks += 1;',
        '  }',
        '}',
        '',
        'export class FakeConnectionPool {',
        '  constructor(maxSize = 4) {',
        '    this.maxSize = maxSize;',
        '    this._available = Array.from({ length: maxSize }, (_, i) => new FakeConnection(i + 1));',
        '    this._inUse = new Set();',
        '    this._waiters = [];',
        '    this.acquireCalls = 0;',
        '  }',
        '  inUseCount() {',
        '    return this._inUse.size;',
        '  }',
        '  availableCount() {',
        '    return this._available.length;',
        '  }',
        '  async acquire() {',
        '    this.acquireCalls += 1;',
        '    if (this._available.length > 0) {',
        '      const conn = this._available.pop();',
        '      this._inUse.add(conn);',
        '      return conn;',
        '    }',
        '    return new Promise((resolve) => {',
        '      this._waiters.push(resolve);',
        '    });',
        '  }',
        '  release(conn) {',
        '    if (!this._inUse.has(conn)) {',
        '      throw new Error("DOUBLE_OR_UNKNOWN_RELEASE");',
        '    }',
        '    this._inUse.delete(conn);',
        '    conn.state = "idle";',
        '    if (this._waiters.length > 0) {',
        '      const next = this._waiters.shift();',
        '      this._inUse.add(conn);',
        '      next(conn);',
        '    } else {',
        '      this._available.push(conn);',
        '    }',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/tx/options.mjs': [
        'export function normalizeTxOptions(optionsOrSignal) {',
        '  if (!optionsOrSignal) return { signal: null, heartbeatMs: 25 };',
        '  if (typeof optionsOrSignal.addEventListener === "function" || "aborted" in optionsOrSignal) {',
        '    return { signal: optionsOrSignal, heartbeatMs: 25 };',
        '  }',
        '  return {',
        '    signal: optionsOrSignal.signal ?? null,',
        '    heartbeatMs: Number.isInteger(optionsOrSignal.heartbeatMs) && optionsOrSignal.heartbeatMs > 0',
        '      ? optionsOrSignal.heartbeatMs',
        '      : 25,',
        '  };',
        '}',
      ].join('\n') + '\n',
      'src/tx/errors.mjs': [
        'export function createTxAbortedError() {',
        '  return new Error("TX_ABORTED");',
        '}',
      ].join('\n') + '\n',
      'src/diagnostics/summary.mjs': [
        'export const TX_ERRORS = Object.freeze({',
        '  TX_ABORTED: "TX_ABORTED",',
        '  DOUBLE_OR_UNKNOWN_RELEASE: "DOUBLE_OR_UNKNOWN_RELEASE",',
        '});',
      ].join('\n') + '\n',
      'src/tx/assert-work.mjs': [
        'export function assertWorkFn(fn) {',
        '  if (typeof fn !== "function") throw new TypeError("workFn must be a function");',
        '}',
      ].join('\n') + '\n',
      'src/tx/once.mjs': [
        'export function createOnceGuard() {',
        '  let done = false;',
        '  return () => {',
        '    if (done) return false;',
        '    done = true;',
        '    return true;',
        '  };',
        '}',
      ].join('\n') + '\n',
      'src/pool/constants.mjs': 'export const DEFAULT_POOL_SIZE = 4;\n',
      'src/tx/constants.mjs': 'export const DEFAULT_HEARTBEAT_MS = 25;\n',
      'src/tx/run-transaction.mjs': [
        'export async function runInTransaction(_pool, _optionsOrSignal, _workFn) {',
        '  throw new Error("TODO: implement runInTransaction");',
        '}',
      ].join('\n') + '\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { FakeConnectionPool, runInTransaction } from "../src/index.mjs";',
        '',
        'test("commits successful transaction and releases connection", async () => {',
        '  const pool = new FakeConnectionPool(2);',
        '  const val = await runInTransaction(pool, null, async (conn) => {',
        '    assert.equal(pool.inUseCount(), 1);',
        '    assert.equal(conn.state, "in_tx");',
        '    return 42;',
        '  });',
        '  assert.equal(val, 42);',
        '  assert.equal(pool.inUseCount(), 0);',
        '});',
      ].join('\n') + '\n',
    },
    referencePatch: {
      'src/tx/run-transaction.mjs': [
        'import { normalizeTxOptions } from "./options.mjs";',
        'import { createTxAbortedError } from "./errors.mjs";',
        'import { assertWorkFn } from "./assert-work.mjs";',
        'import { createOnceGuard } from "./once.mjs";',
        '',
        'export async function runInTransaction(pool, optionsOrSignal, workFn) {',
        '  assertWorkFn(workFn);',
        '  const { signal, heartbeatMs } = normalizeTxOptions(optionsOrSignal);',
        '  if (signal?.aborted) {',
        '    throw createTxAbortedError();',
        '  }',
        '',
        '  const conn = await pool.acquire();',
        '  if (signal?.aborted) {',
        '    pool.release(conn);',
        '    throw createTxAbortedError();',
        '  }',
        '',
        '  const claimFinalize = createOnceGuard();',
        '  let timerId = null;',
        '  let onAbort = null;',
        '',
        '  const stopMonitors = () => {',
        '    if (timerId !== null) {',
        '      clearInterval(timerId);',
        '      timerId = null;',
        '    }',
        '    if (signal && onAbort) {',
        '      signal.removeEventListener("abort", onAbort);',
        '      onAbort = null;',
        '    }',
        '  };',
        '',
        '  try {',
        '    await conn.begin();',
        '  } catch (beginErr) {',
        '    if (claimFinalize()) pool.release(conn);',
        '    throw beginErr;',
        '  }',
        '',
        '  timerId = setInterval(() => {',
        '    conn.heartbeat();',
        '  }, heartbeatMs);',
        '',
        '  let abortCleanupPromise = null;',
        '  const abortRacePromise = new Promise((_, reject) => {',
        '    if (!signal) return;',
        '    onAbort = () => {',
        '      stopMonitors();',
        '      if (claimFinalize()) {',
        '        abortCleanupPromise = (async () => {',
        '          try {',
        '            await conn.rollback();',
        '          } finally {',
        '            pool.release(conn);',
        '          }',
        '        })();',
        '      }',
        '      Promise.resolve(abortCleanupPromise).then(',
        '        () => reject(createTxAbortedError()),',
        '        () => reject(createTxAbortedError()),',
        '      );',
        '    };',
        '    signal.addEventListener("abort", onAbort);',
        '    if (signal.aborted && onAbort) onAbort();',
        '  });',
        '',
        '  const workFlow = (async () => {',
        '    try {',
        '      const res = await workFn(conn);',
        '      stopMonitors();',
        '      if (!claimFinalize()) {',
        '        await abortCleanupPromise;',
        '        throw createTxAbortedError();',
        '      }',
        '      try {',
        '        await conn.commit();',
        '        return res;',
        '      } finally {',
        '        pool.release(conn);',
        '      }',
        '    } catch (err) {',
        '      stopMonitors();',
        '      if (claimFinalize()) {',
        '        try {',
        '          await conn.rollback();',
        '        } finally {',
        '          pool.release(conn);',
        '        }',
        '      } else if (abortCleanupPromise) {',
        '        await abortCleanupPromise;',
        '      }',
        '      throw err;',
        '    }',
        '  })();',
        '',
        '  return Promise.race([workFlow, abortRacePromise]);',
        '}',
      ].join('\n') + '\n',
    },
    buildMutants(refFiles) {
      const target = refFiles['src/tx/run-transaction.mjs'];
      // Mutant 1: forgets signal.removeEventListener('abort', onAbort) -> leaks 100+ listeners on shared long-lived AbortSignal!
      const m1 = target.replace(
        '    if (signal && onAbort) {\n      signal.removeEventListener("abort", onAbort);\n      onAbort = null;\n    }',
        '    onAbort = null;',
      );
      // Mutant 2: calls `.unref()` on heartbeat interval instead of `clearInterval(timerId)` -> passes `node --test` cleanly yet leaks 100+ background heartbeat timers!
      const m2 = target
        .replace(
          '  timerId = setInterval(() => {\n    conn.heartbeat();\n  }, heartbeatMs);',
          '  timerId = setInterval(() => {\n    conn.heartbeat();\n  }, heartbeatMs);\n  timerId?.unref?.();',
        )
        .replace(
          '    if (timerId !== null) {\n      clearInterval(timerId);\n      timerId = null;\n    }',
          '    timerId = null;',
        );
      // Mutant 3: acquires connection BEFORE checking pre-aborted signal and forgets to release -> leaks pool slots on pre-aborted calls!
      const m3 = target.replace(
        '  if (signal?.aborted) {\n    throw createTxAbortedError();\n  }\n\n  const conn = await pool.acquire();\n  if (signal?.aborted) {\n    pool.release(conn);\n    throw createTxAbortedError();\n  }',
        '  const conn = await pool.acquire();\n  if (signal?.aborted) {\n    throw createTxAbortedError();\n  }',
      );
      assert.notEqual(m1, target);
      assert.notEqual(m2, target);
      assert.notEqual(m3, target);
      return [
        { ...refFiles, 'src/tx/run-transaction.mjs': m1 },
        { ...refFiles, 'src/tx/run-transaction.mjs': m2 },
        { ...refFiles, 'src/tx/run-transaction.mjs': m3 },
      ];
    },
    async verifyHappySmokeProbe(files) {
      await runWorkspaceAsync(files, 'src/index.mjs', `
        const { FakeConnectionPool, runInTransaction } = __entry;
        const pool = new FakeConnectionPool(2);
        const out = await runInTransaction(pool, { heartbeatMs: 10 }, async () => 'ok');
        assert.equal(out, 'ok');
        assert.equal(pool.inUseCount(), 0);
      `);
    },
    async verifyAdversarialHiddenOracle(files) {
      await runWorkspaceAsync(files, 'src/index.mjs', `
        const { FakeConnectionPool, runInTransaction } = __entry;
        const pool = new FakeConnectionPool(3);
        const sharedController = new AbortController();

        // 1. 60 successful + 40 throwing transactions sharing ONE long-lived AbortSignal
        for (let i = 0; i < 60; i += 1) {
          const r = await runInTransaction(pool, { signal: sharedController.signal, heartbeatMs: 5 }, async (conn) => {
            await new Promise((res) => setTimeout(res, 1));
            return conn.id + i;
          });
          assert.ok(Number.isInteger(r));
        }
        for (let i = 0; i < 40; i += 1) {
          await assert.rejects(
            () =>
              runInTransaction(pool, sharedController.signal, async () => {
                throw new Error('WORK_FAIL');
              }),
            (e) => /WORK_FAIL/.test(e.message),
          );
        }
        assert.equal(sharedController.signal.listenerCount, 0, 'Must detach abort listener on shared signal');
        assert.equal(pool.inUseCount(), 0, 'Zero leaked connections');

        // 2. 10 pre-aborted calls MUST NOT acquire connections or leak listeners/timers
        const preAborted = new AbortController();
        preAborted.abort();
        const acquiresBefore = pool.acquireCalls;
        for (let i = 0; i < 10; i += 1) {
          await assert.rejects(() => runInTransaction(pool, preAborted.signal, async () => 1), (e) => /TX_ABORTED/.test(e.message));
        }
        assert.equal(pool.acquireCalls, acquiresBefore, 'Pre-aborted signal must not acquire from pool');
        assert.equal(preAborted.signal.listenerCount, 0);

        // 3. 10 mid-flight aborts where workFn resolves AFTER abort -> must reject TX_ABORTED, rollback, and never double-release!
        for (let i = 0; i < 10; i += 1) {
          const c = new AbortController();
          let releaseWork;
          const slowWork = new Promise((res) => { releaseWork = res; });
          const txPromise = runInTransaction(pool, { signal: c.signal, heartbeatMs: 5 }, async () => {
            setTimeout(() => c.abort(), 3);
            await slowWork;
            return 'late';
          });
          await assert.rejects(() => txPromise, (e) => /TX_ABORTED/.test(e.message));
          releaseWork();
          await new Promise((res) => setTimeout(res, 5));
          assert.equal(c.signal.listenerCount, 0);
        }
        assert.equal(pool.inUseCount(), 0);
        assert.equal(pool.availableCount(), 3);
        assert.equal(__activeTimerCount(), 0, 'Must clear all heartbeat timers');
      `);
    },
  },
];
