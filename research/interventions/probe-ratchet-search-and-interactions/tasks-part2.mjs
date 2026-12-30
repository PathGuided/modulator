// Tasks 6..10 of `probe-ratchet-search-and-interactions`:
// - prsi-06-parser-arena-refactor-exports (Oxc-inspired)
// - prsi-07-unwrapped-prefix-symmetric-codec (Jackson-inspired)
// - prsi-08-scheduler-parked-vs-backoff-queue (Kubernetes-inspired)
// - prsi-09-deferred-constraint-ddl-rollback (SQLite-inspired)
// - prsi-10-stream-subrequest-budget-cascades (Caddy-inspired)

import assert from 'node:assert/strict';
import { buildPrsiBrownfieldTask } from './tasks-part1.mjs';

export const PRSI_TASKS_PART2 = [
  // 6. Oxc-inspired: ParserArena reusable budgets + declaration-boundary export visibility
  // across findUnusedBindings (primary), planSafeRenames (secondary), and auditWorkspaceAst (cli/inspect).
  buildPrsiBrownfieldTask({
    id: 'prsi-06-parser-arena-refactor-exports',
    title: 'Reusable ParserArena Budgets, Declaration-Boundary Export Visibility & Collision-Safe Renames',
    requiredExports: [
      'ParserArena',
      'parseProgram',
      'findUnusedBindings',
      'planSafeRenames',
      'auditWorkspaceAst',
    ],
    typesDts: [
      'export declare class ParserArena { constructor(limits?: { maxBytes?: number; maxTokens?: number; maxBlockDepth?: number }); }',
      'export declare function parseProgram(arena: ParserArena, source: string): object;',
      'export declare function findUnusedBindings(ast: object): Array<{ name: string; scope: string; fnName: string | null }>;',
      'export declare function planSafeRenames(ast: object, renameMap: Record<string, string>): object;',
      'export declare function auditWorkspaceAst(arena: ParserArena, filesMap: Record<string, string>, renameMap?: Record<string, string>): Record<string, object>;',
    ].join('\n'),
    specMarkdown: `# Reusable ParserArena Budgets, Declaration-Boundary Export Visibility & Collision-Safe Renames

## Overview
This package parses a lightweight ES module subset (\`export const\`, \`const\`, \`export function\`, \`function\`, \`export { local as alias }\`, expressions, and nested \`{ ... }\` blocks) using a reusable \`ParserArena\`, and analyzes bindings across three entrypoints:
1. \`findUnusedBindings(ast)\` in \`src/core/primary.mjs\`
2. \`planSafeRenames(ast, renameMap)\` in \`src/core/secondary.mjs\`
3. \`auditWorkspaceAst(arena, filesMap, renameMap)\` in \`src/cli/inspect.mjs\`

Currently, \`ParserArena\` leaks token/depth counters across consecutive \`parseProgram\` calls, and all three analyzers use \`isBindingInsideAnyExportUnbounded\` — falsely treating parameters and local \`const\` bindings inside an \`export function\` body as module exports, while missing \`export { localName as publicAlias }\` re-exports.

## Module Grammar Supported
Statements (one per line or semicolon-separated, plus \`{\` / \`}\` block lines):
- \`export const <id> = <expr>;\` / \`const <id> = <expr>;\`
- \`export function <fn>(<p1>, <p2>) {\` ... \`}\` / \`function <fn>(<p1>, <p2>) {\` ... \`}\`
- \`export { <localId> as <publicId>, <otherLocal> };\`
- \`return <expr>;\` or \`<expr>;\` or nested \`{ ... }\` blocks inside functions.
Identifiers in \`<expr>\` are any \`[A-Za-z_][A-Za-z0-9_]*\` tokens outside keywords (\`const\`, \`export\`, \`function\`, \`return\`, \`as\`, \`true\`, \`false\`, \`null\`) and numeric literals.

## Requirements

### REQ-1: \`ParserArena\` Validation & Clean Counter Reset Across Reused Calls
- \`new ParserArena({ maxBytes?, maxTokens?, maxBlockDepth? })\` validates any provided limit as a positive integer (\`>= 1\`); non-integers or \`<= 0\` throw \`PolicyError("INVALID_BUDGET")\`.
- \`parseProgram(arena, source)\` checks \`Buffer.byteLength(source, "utf8") <= maxBytes\`, total lexical tokens \`<= maxTokens\`, and maximum \`{ ... }\` nesting depth \`<= maxBlockDepth\`. Exceeding a limit throws \`PolicyError("BUDGET_EXCEEDED", message, { kind: "bytes" | "tokens" | "depth" })\` (checked in order: \`bytes\`, then \`tokens\` / \`depth\` during tokenization).
- **Arena Reuse**: Every \`parseProgram(arena, source)\` invocation MUST reset per-parse byte, token, and depth counters cleanly at start — including after a previous \`parseProgram\` threw \`BUDGET_EXCEEDED\` — so subsequent valid files parsed on the same \`arena\` never fail from accumulated state.

### REQ-2: Declaration-Boundary Export Visibility (CRITICAL BOUNDARY)
- Module-scope bindings are exported if and only if:
  1. Declared at module top level with \`export const <name> = ...\` or \`export function <name>(...) { ... }\`, OR
  2. Referenced as \`<localId>\` in a top-level \`export { <localId> }\` or \`export { <localId> as <alias> }\` specifier.
- **Function Declaration Boundary**: Parameters and local \`const\` declarations inside an \`export function\` (or nested block inside it) are **function-scoped locals**, NEVER module exports! Export visibility MUST NOT traverse across a function boundary into its parameters or body locals.

### REQ-3: Unused Binding Detection (\`findUnusedBindings\` in \`src/core/primary.mjs\`)
- Returns deterministic array sorted by \`scope\` (\`"function"\` then \`"module"\`, or sorted by \`(fnName ?? "", name)\` — specifically sort lexicographically by \`\`\${fnName ?? ""}:\${name}\`\`): \`Array<{ name: string, scope: "module" | "function", fnName: string | null }>\`.
- Exported module-level bindings (including locals exported via \`export { x as y }\`) are NEVER reported as unused.
- Non-exported module-level \`const\` / \`function\` bindings with zero identifier references in module expressions or function bodies ARE reported (\`scope: "module", fnName: null\`).
- Function parameters and function-body \`const\` bindings inside BOTH non-exported \`function\` AND \`export function\` with zero references inside that function's body ARE reported (\`scope: "function", fnName\`), **EXCEPT** function parameters whose name starts with \`"_"\` (e.g. \`_ctx\`), which remain intentionally exempt (preserve existing underscore-parameter behavior; local \`const _x = 1\` is NOT a parameter and IS reported if unused!).

### REQ-4: Collision-Safe Symbol Renaming (\`planSafeRenames\` in \`src/core/secondary.mjs\`)
- \`planSafeRenames(ast, renameMap)\` (non-mutating on \`ast\`) plans renames for \`{ [oldName]: newName }\`:
  - Module-level exported bindings (including \`export { local as alias }\` targets) CANNOT be renamed and are recorded in \`skippedExports: sortedNames[]\`.
  - Local parameters and local \`const\` bindings inside an \`export function\` ARE local (not exported!) and MUST be renamed when their name appears in \`renameMap\`!
  - If \`newName\` collides with an existing declaration in the same scope, or with a module-scope binding referenced inside that function (or vice versa, a module-scope rename colliding with a function local/param that would shadow/capture it, or two bindings in the same scope mapped to the same \`newName\`), throw \`PolicyError("RENAME_COLLISION")\`.
  - Returns \`{ appliedRenames: Array<{ scope: "module" | "function", fnName: string | null, from: string, to: string }>, skippedExports: string[] }\` with \`appliedRenames\` sorted by \`\`\${fnName ?? ""}:\${from}\`\`.

### REQ-5: Sibling CLI Workspace AST Auditor (\`auditWorkspaceAst\` in \`src/cli/inspect.mjs\`)
- \`auditWorkspaceAst(arena, filesMap, renameMap = {})\` iterates \`Object.entries(filesMap)\` in key order using the shared \`arena\`:
  - If \`parseProgram(arena, src)\` throws \`PolicyError("BUDGET_EXCEEDED")\`, records \`{ ok: false, errorCode: "BUDGET_EXCEEDED", limitKind: err.details.kind }\` for that file and continues auditing remaining files on the same \`arena\`.
  - Otherwise records \`{ ok: true, exportedNames: sortedLocalExportedNames[], unusedBindings, renamePreview }\` using the exact declaration-boundary rules of \`findUnusedBindings\` and \`planSafeRenames\`.

## Verification
- Run \`node --test\` and \`npm run typecheck\`.
`,
    headCoreShared: [
      "import { PolicyError } from '../support/errors.mjs';",
      '',
      'const KEYWORDS = new Set(["const", "export", "function", "return", "as", "true", "false", "null"]);',
      '',
      'export class ParserArena {',
      '  constructor(limits = {}) {',
      '    this.limits = limits;',
      '    this.tokensSeen = 0;',
      '    this.currentDepth = 0;',
      '  }',
      '}',
      '',
      'export function tokenizeLine(line) {',
      '  return line.match(/[A-Za-z_][A-Za-z0-9_]*|\\d+|[{}(),;=]/g) ?? [];',
      '}',
      '',
      'export function extractExprIdentifiers(exprText) {',
      '  const toks = exprText.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? [];',
      '  return toks.filter((t) => !KEYWORDS.has(t) && !/^\\d+$/.test(t));',
      '}',
      '',
      '// Legacy helper shared by primary, secondary, and cli/inspect:',
      '// BUG: treats anything inside an exported parent declaration as exported!',
      'export function isBindingInsideAnyExportUnbounded(binding) {',
      '  return Boolean(binding.isDirectExport || binding.enclosingFnExported);',
      '}',
      '',
      'export function rawParseModule(arena, source) {',
      '  const lines = String(source ?? "").split(/\\r?\\n/);',
      '  const moduleDecls = [];',
      '  const reexports = [];',
      '  const moduleRefs = [];',
      '  const functions = [];',
      '  let curFn = null;',
      '  for (const rawLine of lines) {',
      '    const line = rawLine.trim();',
      '    if (!line || line.startsWith("//")) continue;',
      '    const toks = tokenizeLine(line);',
      '    arena.tokensSeen += toks.length;',
      '    if (arena.limits.maxTokens && arena.tokensSeen > arena.limits.maxTokens) {',
      '      throw new PolicyError("BUDGET_EXCEEDED", "Token budget exceeded", { kind: "tokens" });',
      '    }',
      '    const fnMatch = /^(export\\s+)?function\\s+([A-Za-z_][A-Za-z0-9_]*)\\s*\\(([^)]*)\\)\\s*\\{?$/.exec(line);',
      '    if (fnMatch) {',
      '      const isExp = Boolean(fnMatch[1]);',
      '      const name = fnMatch[2];',
      '      const params = fnMatch[3].split(",").map((s) => s.trim()).filter(Boolean);',
      '      moduleDecls.push({ name, kind: "function", isDirectExport: isExp });',
      '      curFn = { name, isDirectExport: isExp, params, locals: [], bodyRefs: [] };',
      '      functions.push(curFn);',
      '      continue;',
      '    }',
      '    if (line === "}" && curFn) {',
      '      curFn = null;',
      '      continue;',
      '    }',
      '    const constMatch = /^(export\\s+)?const\\s+([A-Za-z_][A-Za-z0-9_]*)\\s*=\\s*(.+?);?$/.exec(line);',
      '    if (constMatch) {',
      '      const isExp = Boolean(constMatch[1]);',
      '      const name = constMatch[2];',
      '      const refs = extractExprIdentifiers(constMatch[3]);',
      '      if (curFn) {',
      '        curFn.locals.push(name);',
      '        curFn.bodyRefs.push(...refs);',
      '      } else {',
      '        moduleDecls.push({ name, kind: "const", isDirectExport: isExp });',
      '        moduleRefs.push(...refs);',
      '      }',
      '      continue;',
      '    }',
      '    const reexpMatch = /^export\\s*\\{([^}]+)\\}\\s*;?$/.exec(line);',
      '    if (reexpMatch && !curFn) {',
      '      for (const part of reexpMatch[1].split(",")) {',
      '        const m = /^([A-Za-z_][A-Za-z0-9_]*)(?:\\s+as\\s+([A-Za-z_][A-Za-z0-9_]*))?$/.exec(part.trim());',
      '        if (m) reexports.push({ local: m[1], exported: m[2] || m[1] });',
      '      }',
      '      continue;',
      '    }',
      '    const refs = extractExprIdentifiers(line);',
      '    if (curFn) curFn.bodyRefs.push(...refs);',
      '    else moduleRefs.push(...refs);',
      '  }',
      '  return { moduleDecls, reexports, moduleRefs, functions };',
      '}',
    ].join('\n') + '\n',
    headCorePrimary: [
      "import { isBindingInsideAnyExportUnbounded, rawParseModule } from './shared.mjs';",
      '',
      'export function parseProgram(arena, source) {',
      '  return rawParseModule(arena, source);',
      '}',
      '',
      'export function findUnusedBindings(ast) {',
      '  const allRefs = new Set([...ast.moduleRefs, ...ast.functions.flatMap((f) => f.bodyRefs)]);',
      '  const unused = [];',
      '  for (const d of ast.moduleDecls) {',
      '    if (isBindingInsideAnyExportUnbounded({ isDirectExport: d.isDirectExport, enclosingFnExported: false })) continue;',
      '    if (!allRefs.has(d.name)) unused.push({ name: d.name, scope: "module", fnName: null });',
      '  }',
      '  for (const fn of ast.functions) {',
      '    const bodySet = new Set(fn.bodyRefs);',
      '    for (const p of fn.params) {',
      '      if (p.startsWith("_")) continue;',
      '      if (isBindingInsideAnyExportUnbounded({ isDirectExport: false, enclosingFnExported: fn.isDirectExport })) continue;',
      '      if (!bodySet.has(p)) unused.push({ name: p, scope: "function", fnName: fn.name });',
      '    }',
      '    for (const loc of fn.locals) {',
      '      if (isBindingInsideAnyExportUnbounded({ isDirectExport: false, enclosingFnExported: fn.isDirectExport })) continue;',
      '      if (!bodySet.has(loc)) unused.push({ name: loc, scope: "function", fnName: fn.name });',
      '    }',
      '  }',
      '  return unused;',
      '}',
    ].join('\n') + '\n',
    headCoreSecondary: [
      "import { isBindingInsideAnyExportUnbounded } from './shared.mjs';",
      '',
      'export function planSafeRenames(ast, renameMap = {}) {',
      '  const appliedRenames = [];',
      '  const skippedExports = [];',
      '  for (const d of ast.moduleDecls) {',
      '    if (!(d.name in renameMap)) continue;',
      '    if (isBindingInsideAnyExportUnbounded({ isDirectExport: d.isDirectExport, enclosingFnExported: false })) {',
      '      skippedExports.push(d.name);',
      '    } else {',
      '      appliedRenames.push({ scope: "module", fnName: null, from: d.name, to: renameMap[d.name] });',
      '    }',
      '  }',
      '  for (const fn of ast.functions) {',
      '    for (const b of [...fn.params, ...fn.locals]) {',
      '      if (!(b in renameMap)) continue;',
      '      if (isBindingInsideAnyExportUnbounded({ isDirectExport: false, enclosingFnExported: fn.isDirectExport })) {',
      '        skippedExports.push(b);',
      '      } else {',
      '        appliedRenames.push({ scope: "function", fnName: fn.name, from: b, to: renameMap[b] });',
      '      }',
      '    }',
      '  }',
      '  return { appliedRenames, skippedExports: [...new Set(skippedExports)].sort() };',
      '}',
    ].join('\n') + '\n',
    headCliInspect: [
      "import { isBindingInsideAnyExportUnbounded, rawParseModule } from '../core/shared.mjs';",
      "import { findUnusedBindings } from '../core/primary.mjs';",
      "import { planSafeRenames } from '../core/secondary.mjs';",
      '',
      'export function auditWorkspaceAst(arena, filesMap = {}, renameMap = {}) {',
      '  const out = {};',
      '  for (const [file, src] of Object.entries(filesMap)) {',
      '    const ast = rawParseModule(arena, src);',
      '    const exportedNames = ast.moduleDecls',
      '      .filter((d) => isBindingInsideAnyExportUnbounded({ isDirectExport: d.isDirectExport, enclosingFnExported: false }))',
      '      .map((d) => d.name)',
      '      .sort();',
      '    out[file] = {',
      '      ok: true,',
      '      exportedNames,',
      '      unusedBindings: findUnusedBindings(ast),',
      '      renamePreview: planSafeRenames(ast, renameMap),',
      '    };',
      '  }',
      '  return out;',
      '}',
    ].join('\n') + '\n',
    headIndex: [
      "export { PolicyError } from './support/errors.mjs';",
      "export { ParserArena } from './core/shared.mjs';",
      "export { parseProgram, findUnusedBindings } from './core/primary.mjs';",
      "export { planSafeRenames } from './core/secondary.mjs';",
      "export { auditWorkspaceAst } from './cli/inspect.mjs';",
    ].join('\n') + '\n',
    baselineTest: [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { ParserArena, parseProgram, findUnusedBindings } from '../src/index.mjs';",
      '',
      "test('top-level non-exported unused const is reported while exported const is kept', () => {",
      '  const arena = new ParserArena({ maxTokens: 100 });',
      '  const ast = parseProgram(arena, "export const pubVal = 1;\\nconst deadVal = 2;");',
      '  assert.deepEqual(findUnusedBindings(ast), [{ name: "deadVal", scope: "module", fnName: null }]);',
      '});',
    ].join('\n') + '\n',
    issueRegressionTest: [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { ParserArena, parseProgram, findUnusedBindings } from '../../src/index.mjs';",
      '',
      "test('upstream issue: underscore-prefixed function parameters remain exempt from unused checks', () => {",
      '  const arena = new ParserArena();',
      '  const ast = parseProgram(arena, [',
      '    "function helper(_req, usedArg) {",',
      '    "  return usedArg;",',
      '    "}",',
      '    "export const out = helper(1, 2);",',
      '  ].join("\\n"));',
      '  assert.deepEqual(findUnusedBindings(ast), []);',
      '});',
    ].join('\n') + '\n',
    referencePatch: {
      'src/core/shared.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        '',
        'const KEYWORDS = new Set(["const", "export", "function", "return", "as", "true", "false", "null"]);',
        '',
        'function validateLimit(val, field) {',
        '  if (val === undefined) return undefined;',
        '  if (!Number.isInteger(val) || val <= 0) {',
        '    throw new PolicyError("INVALID_BUDGET", `${field} must be a positive integer`);',
        '  }',
        '  return val;',
        '}',
        '',
        'export class ParserArena {',
        '  constructor(limits = {}) {',
        '    if (!limits || typeof limits !== "object" || Array.isArray(limits)) {',
        '      throw new PolicyError("INVALID_BUDGET", "limits must be an object");',
        '    }',
        '    this.limits = {',
        '      maxBytes: validateLimit(limits.maxBytes, "maxBytes"),',
        '      maxTokens: validateLimit(limits.maxTokens, "maxTokens"),',
        '      maxBlockDepth: validateLimit(limits.maxBlockDepth, "maxBlockDepth"),',
        '    };',
        '    this.lastParseStats = { bytes: 0, tokens: 0, maxDepth: 0 };',
        '  }',
        '}',
        '',
        'export function tokenizeLine(line) {',
        '  return line.match(/[A-Za-z_][A-Za-z0-9_]*|\\d+|[{}(),;=]/g) ?? [];',
        '}',
        '',
        'export function extractExprIdentifiers(exprText) {',
        '  const toks = exprText.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? [];',
        '  return toks.filter((t) => !KEYWORDS.has(t) && !/^\\d+$/.test(t));',
        '}',
        '',
        'export function getModuleExportedLocalSet(ast) {',
        '  const set = new Set();',
        '  for (const d of ast.moduleDecls) {',
        '    if (d.isDirectExport) set.add(d.name);',
        '  }',
        '  for (const r of ast.reexports) {',
        '    if (ast.moduleDecls.some((d) => d.name === r.local)) {',
        '      set.add(r.local);',
        '    } else {',
        '      set.add(r.local);',
        '    }',
        '  }',
        '  return set;',
        '}',
        '',
        'export function rawParseModule(arena, source) {',
        '  const text = String(source ?? "");',
        '  const byteLen = Buffer.byteLength(text, "utf8");',
        '  arena.lastParseStats = { bytes: byteLen, tokens: 0, maxDepth: 0 };',
        '  if (arena.limits.maxBytes !== undefined && byteLen > arena.limits.maxBytes) {',
        '    throw new PolicyError("BUDGET_EXCEEDED", "Byte budget exceeded", { kind: "bytes" });',
        '  }',
        '',
        '  let tokensSeen = 0;',
        '  let depth = 0;',
        '  let maxDepth = 0;',
        '  const moduleDecls = [];',
        '  const reexports = [];',
        '  const moduleRefs = [];',
        '  const functions = [];',
        '  let curFn = null;',
        '  let fnEntryDepth = 0;',
        '',
        '  const rawLines = text.split(/\\r?\\n/);',
        '  for (const rawLine of rawLines) {',
        '    const stripped = rawLine.replace(/\\/\\/.*$/, "").trim();',
        '    if (!stripped) continue;',
        '    const toks = tokenizeLine(stripped);',
        '    const isReexportLine = /^export\\s*\\{[^}]*\\}\\s*;?$/.test(stripped);',
        '    for (const tok of toks) {',
        '      tokensSeen += 1;',
        '      if (arena.limits.maxTokens !== undefined && tokensSeen > arena.limits.maxTokens) {',
        '        throw new PolicyError("BUDGET_EXCEEDED", "Token budget exceeded", { kind: "tokens" });',
        '      }',
        '      if (tok === "{" && !isReexportLine) {',
        '        depth += 1;',
        '        if (depth > maxDepth) maxDepth = depth;',
        '        if (arena.limits.maxBlockDepth !== undefined && depth > arena.limits.maxBlockDepth) {',
        '          throw new PolicyError("BUDGET_EXCEEDED", "Block depth budget exceeded", { kind: "depth" });',
        '        }',
        '      } else if (tok === "}" && !isReexportLine) {',
        '        depth = Math.max(0, depth - 1);',
        '      }',
        '    }',
        '',
        '    if (isReexportLine && !curFn) {',
        '      const reexpMatch = /^export\\s*\\{([^}]+)\\}\\s*;?$/.exec(stripped);',
        '      if (reexpMatch) {',
        '        for (const part of reexpMatch[1].split(",")) {',
        '          const m = /^([A-Za-z_][A-Za-z0-9_]*)(?:\\s+as\\s+([A-Za-z_][A-Za-z0-9_]*))?$/.exec(part.trim());',
        '          if (m) {',
        '            reexports.push({ local: m[1], exported: m[2] || m[1] });',
        '            moduleRefs.push(m[1]);',
        '          }',
        '        }',
        '      }',
        '      continue;',
        '    }',
        '',
        '    const fnMatch = /^(export\\s+)?function\\s+([A-Za-z_][A-Za-z0-9_]*)\\s*\\(([^)]*)\\)\\s*\\{(.*)$/.exec(stripped);',
        '    if (fnMatch && !curFn) {',
        '      const isExp = Boolean(fnMatch[1]);',
        '      const name = fnMatch[2];',
        '      const params = fnMatch[3].split(",").map((s) => s.trim()).filter(Boolean);',
        '      moduleDecls.push({ name, kind: "function", isDirectExport: isExp });',
        '      curFn = { name, isDirectExport: isExp, params, locals: [], bodyRefs: [] };',
        '      functions.push(curFn);',
        '      fnEntryDepth = depth;',
        '      const tail = fnMatch[4].trim();',
        '      if (tail) {',
        '        const cleanTail = tail.replace(/\\}\\s*$/, "").trim();',
        '        if (cleanTail) curFn.bodyRefs.push(...extractExprIdentifiers(cleanTail));',
        '        if (depth < fnEntryDepth) curFn = null;',
        '      }',
        '      continue;',
        '    }',
        '',
        '    const subStmts = stripped.split(";").map((s) => s.trim()).filter(Boolean);',
        '    for (const stmt of subStmts) {',
        '      const body = stmt.replace(/^[{}]+|[{}]+$/g, "").trim();',
        '      if (!body) continue;',
        '      const constMatch = /^(export\\s+)?const\\s+([A-Za-z_][A-Za-z0-9_]*)\\s*=\\s*(.+)$/.exec(body);',
        '      if (constMatch) {',
        '        const isExp = Boolean(constMatch[1]);',
        '        const name = constMatch[2];',
        '        const refs = extractExprIdentifiers(constMatch[3]);',
        '        if (curFn) {',
        '          curFn.locals.push(name);',
        '          curFn.bodyRefs.push(...refs);',
        '        } else {',
        '          moduleDecls.push({ name, kind: "const", isDirectExport: isExp });',
        '          moduleRefs.push(...refs);',
        '        }',
        '      } else {',
        '        const refs = extractExprIdentifiers(body);',
        '        if (curFn) curFn.bodyRefs.push(...refs);',
        '        else moduleRefs.push(...refs);',
        '      }',
        '    }',
        '',
        '    if (curFn && depth < fnEntryDepth) {',
        '      curFn = null;',
        '    }',
        '  }',
        '  arena.lastParseStats = { bytes: byteLen, tokens: tokensSeen, maxDepth };',
        '  return { moduleDecls, reexports, moduleRefs, functions };',
        '}',
      ].join('\n') + '\n',
      'src/core/primary.mjs': [
        "import { getModuleExportedLocalSet, rawParseModule } from './shared.mjs';",
        '',
        'export function parseProgram(arena, source) {',
        '  return rawParseModule(arena, source);',
        '}',
        '',
        'export function findUnusedBindings(ast) {',
        '  const exportedSet = getModuleExportedLocalSet(ast);',
        '  const unused = [];',
        '',
        '  const moduleUseSet = new Set(ast.moduleRefs);',
        '  for (const fn of ast.functions) {',
        '    const localShadow = new Set([...fn.params, ...fn.locals]);',
        '    for (const ref of fn.bodyRefs) {',
        '      if (!localShadow.has(ref)) moduleUseSet.add(ref);',
        '    }',
        '  }',
        '',
        '  for (const d of ast.moduleDecls) {',
        '    if (exportedSet.has(d.name)) continue;',
        '    if (!moduleUseSet.has(d.name)) {',
        '      unused.push({ name: d.name, scope: "module", fnName: null });',
        '    }',
        '  }',
        '',
        '  for (const fn of ast.functions) {',
        '    const bodySet = new Set(fn.bodyRefs);',
        '    for (const p of fn.params) {',
        '      if (p.startsWith("_")) continue;',
        '      if (!bodySet.has(p)) {',
        '        unused.push({ name: p, scope: "function", fnName: fn.name });',
        '      }',
        '    }',
        '    for (const loc of fn.locals) {',
        '      if (!bodySet.has(loc)) {',
        '        unused.push({ name: loc, scope: "function", fnName: fn.name });',
        '      }',
        '    }',
        '  }',
        '',
        '  return unused.sort((a, b) => `${a.fnName ?? ""}:${a.name}`.localeCompare(`${b.fnName ?? ""}:${b.name}`));',
        '}',
      ].join('\n') + '\n',
      'src/core/secondary.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        "import { getModuleExportedLocalSet } from './shared.mjs';",
        '',
        'export function planSafeRenames(ast, renameMap = {}) {',
        '  const exportedSet = getModuleExportedLocalSet(ast);',
        '  const appliedRenames = [];',
        '  const skippedExports = new Set();',
        '',
        '  const moduleFinalNames = new Map();',
        '  for (const d of ast.moduleDecls) {',
        '    if (d.name in renameMap) {',
        '      if (exportedSet.has(d.name)) {',
        '        skippedExports.add(d.name);',
        '        moduleFinalNames.set(d.name, d.name);',
        '      } else {',
        '        const target = renameMap[d.name];',
        '        moduleFinalNames.set(d.name, target);',
        '        appliedRenames.push({ scope: "module", fnName: null, from: d.name, to: target });',
        '      }',
        '    } else {',
        '      moduleFinalNames.set(d.name, d.name);',
        '    }',
        '  }',
        '',
        '  const seenModTargets = new Set();',
        '  for (const finalName of moduleFinalNames.values()) {',
        '    if (seenModTargets.has(finalName)) {',
        '      throw new PolicyError("RENAME_COLLISION", `Module scope collision on ${finalName}`);',
        '    }',
        '    seenModTargets.add(finalName);',
        '  }',
        '',
        '  for (const fn of ast.functions) {',
        '    const localDecls = [...fn.params, ...fn.locals];',
        '    const localSet = new Set(localDecls);',
        '    const finalLocals = new Map();',
        '    for (const b of localDecls) {',
        '      if (b in renameMap) {',
        '        const target = renameMap[b];',
        '        finalLocals.set(b, target);',
        '        appliedRenames.push({ scope: "function", fnName: fn.name, from: b, to: target });',
        '      } else {',
        '        finalLocals.set(b, b);',
        '      }',
        '    }',
        '    const seenLocalTargets = new Set();',
        '    for (const finalLocal of finalLocals.values()) {',
        '      if (seenLocalTargets.has(finalLocal)) {',
        '        throw new PolicyError("RENAME_COLLISION", `Function ${fn.name} local collision on ${finalLocal}`);',
        '      }',
        '      seenLocalTargets.add(finalLocal);',
        '    }',
        '    // Check capture/shadowing between referenced module bindings and final function locals',
        '    for (const ref of fn.bodyRefs) {',
        '      if (!localSet.has(ref) && moduleFinalNames.has(ref)) {',
        '        const finalOuter = moduleFinalNames.get(ref);',
        '        if (seenLocalTargets.has(finalOuter)) {',
        '          throw new PolicyError("RENAME_COLLISION", `Capture collision on ${finalOuter} in ${fn.name}`);',
        '        }',
        '      }',
        '    }',
        '  }',
        '',
        '  appliedRenames.sort((a, b) => `${a.fnName ?? ""}:${a.from}`.localeCompare(`${b.fnName ?? ""}:${b.from}`));',
        '  return {',
        '    appliedRenames,',
        '    skippedExports: [...skippedExports].sort(),',
        '  };',
        '}',
      ].join('\n') + '\n',
      'src/cli/inspect.mjs': [
        "import { getModuleExportedLocalSet } from '../core/shared.mjs';",
        "import { findUnusedBindings, parseProgram } from '../core/primary.mjs';",
        "import { planSafeRenames } from '../core/secondary.mjs';",
        '',
        'export function auditWorkspaceAst(arena, filesMap = {}, renameMap = {}) {',
        '  const out = {};',
        '  for (const [file, src] of Object.entries(filesMap)) {',
        '    try {',
        '      const ast = parseProgram(arena, src);',
        '      const exportedNames = [...getModuleExportedLocalSet(ast)].sort();',
        '      out[file] = {',
        '        ok: true,',
        '        exportedNames,',
        '        unusedBindings: findUnusedBindings(ast),',
        '        renamePreview: planSafeRenames(ast, renameMap),',
        '      };',
        '    } catch (err) {',
        '      if (err && err.code === "BUDGET_EXCEEDED") {',
        '        out[file] = {',
        '          ok: false,',
        '          errorCode: "BUDGET_EXCEEDED",',
        '          limitKind: err.details?.kind ?? null,',
        '        };',
        '      } else {',
        '        throw err;',
        '      }',
        '    }',
        '  }',
        '  return out;',
        '}',
      ].join('\n') + '\n',
    },
    verifyHappySmoke(mod) {
      const arena = new mod.ParserArena({ maxTokens: 80 });
      const ast = mod.parseProgram(arena, 'export const v = 1;');
      assert.deepEqual(mod.findUnusedBindings(ast), []);
    },
    oracleClauses: [
      {
        id: 'REQ-1',
        verify(mod) {
          assert.throws(() => new mod.ParserArena({ maxTokens: 0 }), (e) => e.code === 'INVALID_BUDGET');
          const arena = new mod.ParserArena({ maxBytes: 120, maxTokens: 16, maxBlockDepth: 2 });
          assert.throws(
            () => mod.parseProgram(arena, 'export function deep() {\n  {\n    {\n      return 1;\n    }\n  }\n}'),
            (e) => e.code === 'BUDGET_EXCEEDED' && e.details?.kind === 'depth',
          );
          // Reusing the SAME arena after failure and across multiple valid files must NOT accumulate tokens!
          const ast1 = mod.parseProgram(arena, 'export const a = 1;\nexport const b = a + 2;');
          const ast2 = mod.parseProgram(arena, 'export const c = 3;\nexport const d = c + 4;');
          assert.equal(ast1.moduleDecls.length, 2);
          assert.equal(ast2.moduleDecls.length, 2);
        },
      },
      {
        id: 'REQ-2',
        verify(mod) {
          const arena = new mod.ParserArena();
          const ast = mod.parseProgram(
            arena,
            [
              'const internalShared = 10;',
              'export function compute(usedParam, deadParam) {',
              '  const usedLocal = usedParam + internalShared;',
              '  const deadLocal = 99;',
              '  return usedLocal;',
              '}',
              'export { internalShared as publicShared };',
            ].join('\n'),
          );
          const unused = mod.findUnusedBindings(ast);
          assert.deepEqual(unused, [
            { name: 'deadLocal', scope: 'function', fnName: 'compute' },
            { name: 'deadParam', scope: 'function', fnName: 'compute' },
          ]);
        },
      },
      {
        id: 'REQ-3',
        verify(mod) {
          const arena = new mod.ParserArena();
          const ast = mod.parseProgram(
            arena,
            [
              'const orphanTop = 42;',
              'export function run(_ignoredCtx, activeArg) {',
              '  const _unusedLocalConst = 7;',
              '  return activeArg;',
              '}',
            ].join('\n'),
          );
          assert.deepEqual(mod.findUnusedBindings(ast), [
            { name: 'orphanTop', scope: 'module', fnName: null },
            { name: '_unusedLocalConst', scope: 'function', fnName: 'run' },
          ]);
        },
      },
      {
        id: 'REQ-4',
        verify(mod) {
          const arena = new mod.ParserArena();
          const ast = mod.parseProgram(
            arena,
            [
              'const baseRate = 5;',
              'const reexportedVal = 9;',
              'export const directPub = 1;',
              'export function calc(itemPrice) {',
              '  const tempTax = itemPrice + baseRate;',
              '  return tempTax;',
              '}',
              'export { reexportedVal as externalVal };',
            ].join('\n'),
          );
          const plan = mod.planSafeRenames(ast, {
            directPub: 'renamedPub',
            reexportedVal: 'renamedReexp',
            baseRate: 'unitRate',
            itemPrice: 'price',
            tempTax: 'taxTotal',
          });
          assert.deepEqual(plan.skippedExports, ['directPub', 'reexportedVal']);
          assert.deepEqual(plan.appliedRenames, [
            { scope: 'module', fnName: null, from: 'baseRate', to: 'unitRate' },
            { scope: 'function', fnName: 'calc', from: 'itemPrice', to: 'price' },
            { scope: 'function', fnName: 'calc', from: 'tempTax', to: 'taxTotal' },
          ]);
          // Capture collision: renaming local tempTax to baseRate while baseRate is referenced inside calc!
          assert.throws(
            () => mod.planSafeRenames(ast, { tempTax: 'baseRate' }),
            (e) => e.code === 'RENAME_COLLISION',
          );
        },
      },
      {
        id: 'REQ-5',
        verify(mod) {
          const arena = new mod.ParserArena({ maxTokens: 32, maxBlockDepth: 2 });
          const report = mod.auditWorkspaceAst(
            arena,
            {
              'a.mjs': 'const secret = 1;\nexport function f(x) {\n  const dead = 2;\n  return x + secret;\n}\nexport { secret as pubSecret };',
              'too_big.mjs': 'const a=1; const b=2; const c=3; const d=4; const e=5; const f=6; const g=7;',
              'c.mjs': 'export function g(y) {\n  return y;\n}',
            },
            { secret: 's2', x: 'argX', y: 'argY' },
          );
          assert.equal(report['a.mjs'].ok, true);
          assert.deepEqual(report['a.mjs'].exportedNames, ['f', 'secret']);
          assert.deepEqual(report['a.mjs'].unusedBindings, [{ name: 'dead', scope: 'function', fnName: 'f' }]);
          assert.deepEqual(report['a.mjs'].renamePreview.skippedExports, ['secret']);
          assert.deepEqual(report['a.mjs'].renamePreview.appliedRenames, [
            { scope: 'function', fnName: 'f', from: 'x', to: 'argX' },
          ]);
          assert.deepEqual(report['too_big.mjs'], {
            ok: false,
            errorCode: 'BUDGET_EXCEEDED',
            limitKind: 'tokens',
          });
          assert.equal(report['c.mjs'].ok, true);
          assert.deepEqual(report['c.mjs'].renamePreview.appliedRenames, [
            { scope: 'function', fnName: 'g', from: 'y', to: 'argY' },
          ]);
        },
      },
    ],
    buildMutants(refFiles) {
      return [
        // Mutant 1: Sibling secondary miss — planSafeRenames still skips locals inside export function!
        {
          ...refFiles,
          'src/core/secondary.mjs': refFiles['src/core/secondary.mjs'].replace(
            'if (b in renameMap) {',
            'if (b in renameMap) {\n        if (fn.isDirectExport) { skippedExports.add(b); finalLocals.set(b, b); continue; }',
          ),
        },
        // Mutant 2: Arena reuse bug — accumulated token count across calls on the same ParserArena instance
        {
          ...refFiles,
          'src/core/shared.mjs': refFiles['src/core/shared.mjs'].replace(
            'tokensSeen += 1;\n      if (arena.limits.maxTokens !== undefined && tokensSeen > arena.limits.maxTokens) {',
            'tokensSeen += 1; arena._leakedTokens = (arena._leakedTokens ?? 0) + 1;\n      if (arena.limits.maxTokens !== undefined && arena._leakedTokens > arena.limits.maxTokens) {',
          ),
        },
        // Mutant 3: Sibling CLI miss — auditWorkspaceAst omits re-exported locals from exportedNames
        {
          ...refFiles,
          'src/cli/inspect.mjs': refFiles['src/cli/inspect.mjs'].replace(
            '[...getModuleExportedLocalSet(ast)].sort()',
            'ast.moduleDecls.filter((d) => d.isDirectExport).map((d) => d.name).sort()',
          ),
        },
      ];
    },
  }),

  // 7. Jackson-inspired: Multi-level @unwrapped outer+inner prefix/suffix accumulation,
  // symmetric flattenRecord & hydrateRecord, atomic hydrateBatchTransactional, and inspectFlattenedSchema.
  buildPrsiBrownfieldTask({
    id: 'prsi-07-unwrapped-prefix-symmetric-codec',
    title: 'Multi-Level Unwrapped Prefix/Suffix Accumulation, Symmetric Hydration & Transactional Batches',
    requiredExports: [
      'SchemaRegistry',
      'flattenRecord',
      'hydrateRecord',
      'hydrateBatchTransactional',
      'inspectFlattenedSchema',
    ],
    typesDts: [
      'export declare class SchemaRegistry { constructor(); register(name: string, fields: object[]): this; }',
      'export declare function flattenRecord(registry: SchemaRegistry, schemaName: string, record: object): Record<string, unknown>;',
      'export declare function hydrateRecord(registry: SchemaRegistry, schemaName: string, flat: Record<string, unknown>, opts?: { strict?: boolean }): object;',
      'export declare function hydrateBatchTransactional(registry: SchemaRegistry, schemaName: string, rows: Array<Record<string, unknown>>, targetSink: object[], opts?: { strict?: boolean }): number;',
      'export declare function inspectFlattenedSchema(registry: SchemaRegistry, schemaName: string): Array<{ flatKey: string; path: string[]; required: boolean; type: string }>;',
    ].join('\n'),
    specMarkdown: `# Multi-Level Unwrapped Prefix/Suffix Accumulation, Symmetric Hydration & Transactional Batches

## Overview
\`SchemaRegistry\` defines structured object schemas whose fields may either be scalar leaves (\`{ name, type: "string" | "number" | "boolean", required?: boolean }\`), nested sub-objects (\`{ name, schema: "<SubSchema>", unwrapped?: boolean, prefix?: string, suffix?: string, required?: boolean }\`).

Three entrypoints operate on registered schemas:
1. \`flattenRecord(registry, schemaName, record)\` in \`src/core/primary.mjs\`
2. \`hydrateRecord(registry, schemaName, flat, opts)\` and \`hydrateBatchTransactional(...)\` in \`src/core/secondary.mjs\`
3. \`inspectFlattenedSchema(registry, schemaName)\` in \`src/cli/inspect.mjs\`

Currently, all three use \`singleLevelAffixKey\` from \`src/core/shared.mjs\`, dropping outer prefixes/suffixes when unwrapped sub-schemas nest two or more levels deep, failing to detect key collisions, materializing empty optional unwrapped objects instead of \`null\`, and leaving partial rows in \`targetSink\` when \`hydrateBatchTransactional\` fails mid-batch.

## Requirements

### REQ-1: Multi-Level Unwrapped Prefix & Suffix Accumulation
- When a field has \`unwrapped: true\` referencing \`schema: SubSchema\`, its fields are flattened inline into the enclosing object:
  - **Prefixes accumulate outer-to-inner**: \`accumulatedPrefix = outerPrefix + (field.prefix ?? "")\`.
  - **Suffixes accumulate inner-to-outer** (wrapping outward): \`accumulatedSuffix = (field.suffix ?? "") + outerSuffix\`.
  - Example: \`Account\` unwraps \`billing\` (\`prefix: "bill_", suffix: "_v1"\`), and \`Billing\` unwraps \`address\` (\`prefix: "addr_", suffix: "_raw"\`). Leaf \`city\` flattens to \`"bill_addr_city_raw_v1"\`!
- When a sub-schema field has \`unwrapped: false\` (or \`unwrapped\` omitted), it remains a nested sub-object under \` outerPrefix + field.name + outerSuffix \` in the current container, and inside that nested sub-object its own inner fields start with fresh \`prefix = ""\` and \`suffix = ""\` (though that sub-object may itself unwrap its own children inside itself!).

### REQ-2: Symmetric \`flattenRecord\` & \`hydrateRecord\` With Optional-Null Unwrapped Semantics
- \`flattenRecord(registry, schemaName, record)\` validates required fields (\`required: true\` missing/\`undefined\`/\`null\` throws \`PolicyError("MISSING_REQUIRED")\` — note: if an optional unwrapped sub-object is \`null\` or \`undefined\`, all of its flattened leaf keys are omitted from the output object rather than throwing even if the child schema has \`required: true\` inner fields!).
- \`hydrateRecord(registry, schemaName, flat, { strict = false } = {})\` reconstructs the nested object symmetrically:
  - **Optional Unwrapped All-Absent Rule (CRITICAL BOUNDARY)**: For an unwrapped sub-object field with \`required: false\` (the default when \`required\` is not \`true\`), if **every** flattened leaf key belonging to that unwrapped subtree is \`undefined\` or \`null\` in \`flat\`, \`hydrateRecord\` MUST set that sub-object property to \`null\` (NOT \`{ city: undefined, ... }\`!) and MUST NOT throw \`MISSING_REQUIRED\` for inner required leaves of that absent optional sub-object.
  - Conversely, if **at least one** leaf key in that optional unwrapped subtree has a non-nullish value in \`flat\`, the sub-object is partially present and any inner \`required: true\` leaf that is missing/\`null\` MUST throw \`PolicyError("MISSING_REQUIRED")\`.
  - Scalar type validation: if a present non-nullish leaf value does not match \`field.type\` (\`typeof val !== field.type\`, or \`Number.isNaN(val)\` for \`"number"\`), throw \`PolicyError("TYPE_MISMATCH")\`.

### REQ-3: Flattened Key Collision Detection & \`strict: true\` Unknown-Key Rejection
- If two fields in the same flattened container resolve to the exact same \`flatKey\` (e.g. direct field \`"bill_code"\` colliding with unwrapped \`prefix: "bill_"\` + \`"code"\`), \`flattenRecord\`, \`hydrateRecord\`, and \`inspectFlattenedSchema\` MUST throw \`PolicyError("SCHEMA_KEY_COLLISION")\`.
- When \`opts.strict === true\`, \`hydrateRecord\` (both at top level and inside non-unwrapped nested sub-objects) throws \`PolicyError("UNKNOWN_FLAT_KEY")\` if \`flat\` contains any key not belonging to the flattened schema. When \`strict === false\` (default), unknown extra keys are ignored cleanly.

### REQ-4: Atomic \`hydrateBatchTransactional\` Without Sink or Input Mutation
- \`hydrateBatchTransactional(registry, schemaName, rows, targetSink, opts)\` hydrates all \`rows\` and appends them to \`targetSink\` (returning the count of appended records):
  - If ANY row throws (e.g. \`MISSING_REQUIRED\`, \`TYPE_MISMATCH\`, \`UNKNOWN_FLAT_KEY\`, \`SCHEMA_KEY_COLLISION\`), \`targetSink\` MUST remain completely unchanged (exact pre-call length and contents, preserving any pre-existing elements already in \`targetSink\`) and caller \`rows\` MUST NOT be mutated.

### REQ-5: Sibling CLI Schema Inspector Parity (\`inspectFlattenedSchema\` in \`src/cli/inspect.mjs\`)
- \`inspectFlattenedSchema(registry, schemaName)\` validates collisions (\`SCHEMA_KEY_COLLISION\`) and returns an array in declaration order of \`{ flatKey, path: string[], required: boolean, type: string }\` where:
  - \`flatKey\` uses the exact multi-level outer-to-inner prefix and inner-to-outer suffix accumulation,
  - \`path\` is the logical property path array (e.g. \`["billing", "address", "city"]\`),
  - \`required\` is \`true\` iff every ancestor unwrapped link along \`path\` AND the leaf itself have \`required === true\`,
  - non-unwrapped sub-schema fields appear as \`type: "object:<SubSchema>"\` at their container \`flatKey\`.

## Verification
- Run \`node --test\` and \`npm run typecheck\`.
`,
    headCoreShared: [
      "import { PolicyError } from '../support/errors.mjs';",
      '',
      'export class SchemaRegistry {',
      '  constructor() {',
      '    this.schemas = new Map();',
      '  }',
      '  register(name, fields) {',
      '    this.schemas.set(name, fields.map((f) => ({ ...f })));',
      '    return this;',
      '  }',
      '  get(name) {',
      '    const s = this.schemas.get(name);',
      '    if (!s) throw new PolicyError("UNKNOWN_SCHEMA", `Unknown schema ${name}`);',
      '    return s;',
      '  }',
      '}',
      '',
      '// Legacy helper shared by primary, secondary, and cli/inspect:',
      '// BUG: only applies 1-level local prefix/suffix!',
      'export function singleLevelAffixKey(field, parentField = null) {',
      '  const p = parentField?.prefix ?? "";',
      '  const s = parentField?.suffix ?? "";',
      '  return `${p}${field.name}${s}`;',
      '}',
    ].join('\n') + '\n',
    headCorePrimary: [
      "import { singleLevelAffixKey } from './shared.mjs';",
      '',
      'export function flattenRecord(registry, schemaName, record) {',
      '  const fields = registry.get(schemaName);',
      '  const out = {};',
      '  for (const f of fields) {',
      '    const val = record?.[f.name];',
      '    if (f.schema && f.unwrapped) {',
      '      const subFields = registry.get(f.schema);',
      '      for (const sf of subFields) {',
      '        if ( val && val[sf.name] !== undefined ) {',
      '          out[singleLevelAffixKey(sf, f)] = val[sf.name];',
      '        }',
      '      }',
      '    } else if (val !== undefined) {',
      '      out[singleLevelAffixKey(f)] = val;',
      '    }',
      '  }',
      '  return out;',
      '}',
    ].join('\n') + '\n',
    headCoreSecondary: [
      "import { singleLevelAffixKey } from './shared.mjs';",
      '',
      'export function hydrateRecord(registry, schemaName, flat) {',
      '  const fields = registry.get(schemaName);',
      '  const out = {};',
      '  for (const f of fields) {',
      '    if (f.schema && f.unwrapped) {',
      '      const subFields = registry.get(f.schema);',
      '      const sub = {};',
      '      for (const sf of subFields) {',
      '        const k = singleLevelAffixKey(sf, f);',
      '        if (flat[k] !== undefined) sub[sf.name] = flat[k];',
      '      }',
      '      out[f.name] = sub;',
      '    } else if (flat[f.name] !== undefined) {',
      '      out[f.name] = flat[f.name];',
      '    }',
      '  }',
      '  return out;',
      '}',
      '',
      'export function hydrateBatchTransactional(registry, schemaName, rows, targetSink, opts) {',
      '  let count = 0;',
      '  for (const r of rows) {',
      '    targetSink.push(hydrateRecord(registry, schemaName, r, opts));',
      '    count += 1;',
      '  }',
      '  return count;',
      '}',
    ].join('\n') + '\n',
    headCliInspect: [
      "import { singleLevelAffixKey } from '../core/shared.mjs';",
      '',
      'export function inspectFlattenedSchema(registry, schemaName) {',
      '  const fields = registry.get(schemaName);',
      '  const entries = [];',
      '  for (const f of fields) {',
      '    if (f.schema && f.unwrapped) {',
      '      for (const sf of registry.get(f.schema)) {',
      '        entries.push({',
      '          flatKey: singleLevelAffixKey(sf, f),',
      '          path: [f.name, sf.name],',
      '          required: Boolean(f.required && sf.required),',
      '          type: sf.type || `object:${sf.schema}`,',
      '        });',
      '      }',
      '    } else {',
      '      entries.push({',
      '        flatKey: singleLevelAffixKey(f),',
      '        path: [f.name],',
      '        required: Boolean(f.required),',
      '        type: f.schema ? `object:${f.schema}` : f.type,',
      '      });',
      '    }',
      '  }',
      '  return entries;',
      '}',
    ].join('\n') + '\n',
    headIndex: [
      "export { PolicyError } from './support/errors.mjs';",
      "export { SchemaRegistry } from './core/shared.mjs';",
      "export { flattenRecord } from './core/primary.mjs';",
      "export { hydrateRecord, hydrateBatchTransactional } from './core/secondary.mjs';",
      "export { inspectFlattenedSchema } from './cli/inspect.mjs';",
    ].join('\n') + '\n',
    baselineTest: [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { SchemaRegistry, flattenRecord, hydrateRecord } from '../src/index.mjs';",
      '',
      "test('single-level unwrapped prefix flattens and hydrates basic fields', () => {",
      '  const reg = new SchemaRegistry()',
      '    .register("Coords", [{ name: "lat", type: "number", required: true }])',
      '    .register("Place", [{ name: "id", type: "string", required: true }, { name: "geo", schema: "Coords", unwrapped: true, prefix: "geo_", required: true }]);',
      '  const flat = flattenRecord(reg, "Place", { id: "p1", geo: { lat: 42 } });',
      '  assert.deepEqual(flat, { id: "p1", geo_lat: 42 });',
      '  assert.deepEqual(hydrateRecord(reg, "Place", flat), { id: "p1", geo: { lat: 42 } });',
      '});',
    ].join('\n') + '\n',
    issueRegressionTest: [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { SchemaRegistry, flattenRecord, hydrateRecord } from '../../src/index.mjs';",
      '',
      "test('upstream issue: non-unwrapped sub-schema remains nested object and undefined optional scalars are omitted', () => {",
      '  const reg = new SchemaRegistry()',
      '    .register("Meta", [{ name: "tag", type: "string", required: true }, { name: "note", type: "string" }])',
      '    .register("Doc", [{ name: "title", type: "string", required: true }, { name: "meta", schema: "Meta", unwrapped: false, required: true }]);',
      '  const flat = flattenRecord(reg, "Doc", { title: "hello", meta: { tag: "v1" } });',
      '  assert.deepEqual(flat, { title: "hello", meta: { tag: "v1" } });',
      '  assert.deepEqual(hydrateRecord(reg, "Doc", flat), { title: "hello", meta: { tag: "v1" } });',
      '});',
    ].join('\n') + '\n',
    referencePatch: {
      'src/core/shared.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        '',
        'export class SchemaRegistry {',
        '  constructor() {',
        '    this.schemas = new Map();',
        '  }',
        '  register(name, fields) {',
        '    this.schemas.set(name, fields.map((f) => ({ ...f })));',
        '    return this;',
        '  }',
        '  get(name) {',
        '    const s = this.schemas.get(name);',
        '    if (!s) throw new PolicyError("UNKNOWN_SCHEMA", `Unknown schema ${name}`);',
        '    return s;',
        '  }',
        '}',
        '',
        'export function compileFlattenedPlan(registry, schemaName, prefix = "", suffix = "", pathPrefix = [], allAncestorsRequired = true, seenKeys = null) {',
        '  const isRoot = seenKeys === null;',
        '  const keySet = seenKeys ?? new Set();',
        '  const fields = registry.get(schemaName);',
        '  const descriptors = [];',
        '',
        '  for (const f of fields) {',
        '    const nextPath = [...pathPrefix, f.name];',
        '    const effReq = Boolean(allAncestorsRequired && f.required === true);',
        '    if (f.schema && f.unwrapped === true) {',
        '      const nextPrefix = `${prefix}${f.prefix ?? ""}`;',
        '      const nextSuffix = `${f.suffix ?? ""}${suffix}`;',
        '      const childDescs = compileFlattenedPlan(registry, f.schema, nextPrefix, nextSuffix, nextPath, effReq, keySet);',
        '      descriptors.push(...childDescs);',
        '    } else {',
        '      const flatKey = `${prefix}${f.name}${suffix}`;',
        '      if (keySet.has(flatKey)) {',
        '        throw new PolicyError("SCHEMA_KEY_COLLISION", `Duplicate flattened key ${flatKey}`);',
        '      }',
        '      keySet.add(flatKey);',
        '      if (f.schema) {',
        '        // Validate nested non-unwrapped schema collisions too',
        '        compileFlattenedPlan(registry, f.schema);',
        '      }',
        '      descriptors.push({',
        '        flatKey,',
        '        path: nextPath,',
        '        required: effReq,',
        '        type: f.schema ? `object:${f.schema}` : f.type,',
        '        subSchema: f.schema ?? null,',
        '        fieldDef: f,',
        '      });',
        '    }',
        '  }',
        '  if (isRoot) void keySet;',
        '  return descriptors;',
        '}',
        '',
        'export function validateScalarType(val, expectedType, label) {',
        '  if (expectedType === "number") {',
        '    if (typeof val !== "number" || Number.isNaN(val)) {',
        '      throw new PolicyError("TYPE_MISMATCH", `Expected number for ${label}`);',
        '    }',
        '    return;',
        '  }',
        '  if (expectedType === "string" || expectedType === "boolean") {',
        '    if (typeof val !== expectedType) {',
        '      throw new PolicyError("TYPE_MISMATCH", `Expected ${expectedType} for ${label}`);',
        '    }',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/core/primary.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        "import { compileFlattenedPlan, validateScalarType } from './shared.mjs';",
        '',
        'function flattenInto(registry, schemaName, record, out, prefix, suffix) {',
        '  const fields = registry.get(schemaName);',
        '  for (const f of fields) {',
        '    const val = record != null ? record[f.name] : undefined;',
        '    if (f.schema && f.unwrapped === true) {',
        '      if (val === undefined || val === null) {',
        '        if (f.required === true) {',
        '          throw new PolicyError("MISSING_REQUIRED", `Missing required unwrapped object ${f.name}`);',
        '        }',
        '        continue;',
        '      }',
        '      if (typeof val !== "object" || Array.isArray(val)) {',
        '        throw new PolicyError("TYPE_MISMATCH", `Expected object for ${f.name}`);',
        '      }',
        '      flattenInto(registry, f.schema, val, out, `${prefix}${f.prefix ?? ""}`, `${f.suffix ?? ""}${suffix}`);',
        '    } else if (f.schema) {',
        '      const flatKey = `${prefix}${f.name}${suffix}`;',
        '      if (val === undefined || val === null) {',
        '        if (f.required === true) {',
        '          throw new PolicyError("MISSING_REQUIRED", `Missing required nested object ${f.name}`);',
        '        }',
        '        if (val === null) out[flatKey] = null;',
        '        continue;',
        '      }',
        '      if (typeof val !== "object" || Array.isArray(val)) {',
        '        throw new PolicyError("TYPE_MISMATCH", `Expected object for ${f.name}`);',
        '      }',
        '      out[flatKey] = flattenRecord(registry, f.schema, val);',
        '    } else {',
        '      const flatKey = `${prefix}${f.name}${suffix}`;',
        '      if (val === undefined || val === null) {',
        '        if (f.required === true) {',
        '          throw new PolicyError("MISSING_REQUIRED", `Missing required field ${flatKey}`);',
        '        }',
        '        continue;',
        '      }',
        '      validateScalarType(val, f.type, flatKey);',
        '      out[flatKey] = val;',
        '    }',
        '  }',
        '}',
        '',
        'export function flattenRecord(registry, schemaName, record) {',
        '  compileFlattenedPlan(registry, schemaName);',
        '  if (!record || typeof record !== "object" || Array.isArray(record)) {',
        '    throw new PolicyError("TYPE_MISMATCH", "Record must be an object");',
        '  }',
        '  const out = {};',
        '  flattenInto(registry, schemaName, record, out, "", "");',
        '  return out;',
        '}',
      ].join('\n') + '\n',
      'src/core/secondary.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        "import { compileFlattenedPlan, validateScalarType } from './shared.mjs';",
        '',
        'function collectSubtreeKeys(registry, schemaName, prefix, suffix) {',
        '  const keys = [];',
        '  for (const f of registry.get(schemaName)) {',
        '    if (f.schema && f.unwrapped === true) {',
        '      keys.push(...collectSubtreeKeys(registry, f.schema, `${prefix}${f.prefix ?? ""}`, `${f.suffix ?? ""}${suffix}`));',
        '    } else {',
        '      keys.push(`${prefix}${f.name}${suffix}`);',
        '    }',
        '  }',
        '  return keys;',
        '}',
        '',
        'function hydrateNode(registry, schemaName, flat, prefix, suffix, opts) {',
        '  const fields = registry.get(schemaName);',
        '  const out = {};',
        '  for (const f of fields) {',
        '    if (f.schema && f.unwrapped === true) {',
        '      const nextP = `${prefix}${f.prefix ?? ""}`;',
        '      const nextS = `${f.suffix ?? ""}${suffix}`;',
        '      const subtreeKeys = collectSubtreeKeys(registry, f.schema, nextP, nextS);',
        '      const anyPresent = subtreeKeys.some((k) => flat[k] !== undefined && flat[k] !== null);',
        '      if (!anyPresent) {',
        '        if (f.required === true && subtreeKeys.length > 0) {',
        '          // Check if the child actually had any required fields, or required unwrapped container itself',
        '          throw new PolicyError("MISSING_REQUIRED", `Missing required unwrapped object ${f.name}`);',
        '        }',
        '        out[f.name] = null;',
        '      } else {',
        '        out[f.name] = hydrateNode(registry, f.schema, flat, nextP, nextS, opts);',
        '      }',
        '    } else if (f.schema) {',
        '      const flatKey = `${prefix}${f.name}${suffix}`;',
        '      const rawSub = flat[flatKey];',
        '      if (rawSub === undefined || rawSub === null) {',
        '        if (f.required === true) {',
        '          throw new PolicyError("MISSING_REQUIRED", `Missing required nested object ${flatKey}`);',
        '        }',
        '        if (rawSub === null) out[f.name] = null;',
        '        continue;',
        '      }',
        '      if (typeof rawSub !== "object" || Array.isArray(rawSub)) {',
        '        throw new PolicyError("TYPE_MISMATCH", `Expected object for ${flatKey}`);',
        '      }',
        '      out[f.name] = hydrateRecord(registry, f.schema, rawSub, opts);',
        '    } else {',
        '      const flatKey = `${prefix}${f.name}${suffix}`;',
        '      const val = flat[flatKey];',
        '      if (val === undefined || val === null) {',
        '        if (f.required === true) {',
        '          throw new PolicyError("MISSING_REQUIRED", `Missing required field ${flatKey}`);',
        '        }',
        '        continue;',
        '      }',
        '      validateScalarType(val, f.type, flatKey);',
        '      out[f.name] = val;',
        '    }',
        '  }',
        '  return out;',
        '}',
        '',
        'export function hydrateRecord(registry, schemaName, flat, opts = {}) {',
        '  const plan = compileFlattenedPlan(registry, schemaName);',
        '  if (!flat || typeof flat !== "object" || Array.isArray(flat)) {',
        '    throw new PolicyError("TYPE_MISMATCH", "Flat input must be an object");',
        '  }',
        '  if (opts?.strict === true) {',
        '    const allowed = new Set(plan.map((d) => d.flatKey));',
        '    for (const k of Object.keys(flat)) {',
        '      if (!allowed.has(k)) {',
        '        throw new PolicyError("UNKNOWN_FLAT_KEY", `Unknown flattened key ${k}`);',
        '      }',
        '    }',
        '  }',
        '  return hydrateNode(registry, schemaName, flat, "", "", opts);',
        '}',
        '',
        'export function hydrateBatchTransactional(registry, schemaName, rows, targetSink, opts = {}) {',
        '  if (!Array.isArray(rows) || !Array.isArray(targetSink)) {',
        '    throw new PolicyError("TYPE_MISMATCH", "rows and targetSink must be arrays");',
        '  }',
        '  const staged = [];',
        '  for (const row of rows) {',
        '    staged.push(hydrateRecord(registry, schemaName, row, opts));',
        '  }',
        '  targetSink.push(...staged);',
        '  return staged.length;',
        '}',
      ].join('\n') + '\n',
      'src/cli/inspect.mjs': [
        "import { compileFlattenedPlan } from '../core/shared.mjs';",
        '',
        'export function inspectFlattenedSchema(registry, schemaName) {',
        '  return compileFlattenedPlan(registry, schemaName).map((d) => ({',
        '    flatKey: d.flatKey,',
        '    path: d.path,',
        '    required: d.required,',
        '    type: d.type,',
        '  }));',
        '}',
      ].join('\n') + '\n',
    },
    verifyHappySmoke(mod) {
      const reg = new mod.SchemaRegistry()
        .register('Leaf', [{ name: 'x', type: 'number', required: true }])
        .register('Root', [{ name: 'leaf', schema: 'Leaf', unwrapped: true, prefix: 'l_', required: true }]);
      const f = mod.flattenRecord(reg, 'Root', { leaf: { x: 7 } });
      assert.deepEqual(f, { l_x: 7 });
    },
    oracleClauses: [
      {
        id: 'REQ-1',
        verify(mod) {
          const reg = new mod.SchemaRegistry()
            .register('Address', [
              { name: 'city', type: 'string', required: true },
              { name: 'zip', type: 'string' },
            ])
            .register('Billing', [
              { name: 'address', schema: 'Address', unwrapped: true, prefix: 'addr_', suffix: '_raw', required: true },
            ])
            .register('Account', [
              { name: 'id', type: 'string', required: true },
              { name: 'billing', schema: 'Billing', unwrapped: true, prefix: 'bill_', suffix: '_v1', required: true },
            ]);
          const orig = { id: 'a1', billing: { address: { city: 'Austin', zip: '78701' } } };
          const flat = mod.flattenRecord(reg, 'Account', orig);
          assert.deepEqual(flat, {
            id: 'a1',
            bill_addr_city_raw_v1: 'Austin',
            bill_addr_zip_raw_v1: '78701',
          });
          assert.deepEqual(mod.hydrateRecord(reg, 'Account', flat), orig);
        },
      },
      {
        id: 'REQ-2',
        verify(mod) {
          const reg = new mod.SchemaRegistry()
            .register('Addr', [
              { name: 'city', type: 'string', required: true },
              { name: 'line2', type: 'string' },
            ])
            .register('User', [
              { name: 'handle', type: 'string', required: true },
              { name: 'shipping', schema: 'Addr', unwrapped: true, prefix: 'ship_', required: false },
            ]);
          // All shipping keys absent -> shipping hydrates to null (not { city: undefined } and not throwing!)
          const hydratedAbsent = mod.hydrateRecord(reg, 'User', { handle: 'ada' });
          assert.deepEqual(hydratedAbsent, { handle: 'ada', shipping: null });
          assert.deepEqual(mod.flattenRecord(reg, 'User', hydratedAbsent), { handle: 'ada' });
          // Partial optional unwrapped presence missing inner required `ship_city` MUST throw MISSING_REQUIRED!
          assert.throws(
            () => mod.hydrateRecord(reg, 'User', { handle: 'ada', ship_line2: 'Apt 4' }),
            (e) => e.code === 'MISSING_REQUIRED',
          );
        },
      },
      {
        id: 'REQ-3',
        verify(mod) {
          const badReg = new mod.SchemaRegistry()
            .register('Sub', [{ name: 'code', type: 'string', required: true }])
            .register('Dup', [
              { name: 'sub_code', type: 'string' },
              { name: 'sub', schema: 'Sub', unwrapped: true, prefix: 'sub_' },
            ]);
          assert.throws(() => mod.flattenRecord(badReg, 'Dup', { sub_code: 'x' }), (e) => e.code === 'SCHEMA_KEY_COLLISION');
          assert.throws(() => mod.inspectFlattenedSchema(badReg, 'Dup'), (e) => e.code === 'SCHEMA_KEY_COLLISION');

          const okReg = new mod.SchemaRegistry().register('Item', [{ name: 'sku', type: 'string', required: true }]);
          assert.deepEqual(mod.hydrateRecord(okReg, 'Item', { sku: 's1', stray: 1 }, { strict: false }), { sku: 's1' });
          assert.throws(
            () => mod.hydrateRecord(okReg, 'Item', { sku: 's1', stray: 1 }, { strict: true }),
            (e) => e.code === 'UNKNOWN_FLAT_KEY',
          );
        },
      },
      {
        id: 'REQ-4',
        verify(mod) {
          const reg = new mod.SchemaRegistry().register('Order', [
            { name: 'id', type: 'string', required: true },
            { name: 'qty', type: 'number', required: true },
          ]);
          const sink = [{ id: 'existing', qty: 1 }];
          const rows = [
            { id: 'o1', qty: 2 },
            { id: 'o2', qty: 'not-a-number' },
          ];
          assert.throws(
            () => mod.hydrateBatchTransactional(reg, 'Order', rows, sink, { strict: true }),
            (e) => e.code === 'TYPE_MISMATCH',
          );
          assert.deepEqual(sink, [{ id: 'existing', qty: 1 }]);
        },
      },
      {
        id: 'REQ-5',
        verify(mod) {
          const reg = new mod.SchemaRegistry()
            .register('Leaf', [{ name: 'code', type: 'string', required: true }])
            .register('Mid', [{ name: 'leaf', schema: 'Leaf', unwrapped: true, prefix: 'in_', suffix: '_a', required: false }])
            .register('Top', [
              { name: 'mid', schema: 'Mid', unwrapped: true, prefix: 'out_', suffix: '_b', required: true },
              { name: 'raw', schema: 'Leaf', unwrapped: false, required: true },
            ]);
          assert.deepEqual(mod.inspectFlattenedSchema(reg, 'Top'), [
            { flatKey: 'out_in_code_a_b', path: ['mid', 'leaf', 'code'], required: false, type: 'string' },
            { flatKey: 'raw', path: ['raw'], required: true, type: 'object:Leaf' },
          ]);
        },
      },
    ],
    buildMutants(refFiles) {
      return [
        // Mutant 1: Outer/inner suffix order reversed (`${suffix}${f.suffix ?? ""}` instead of `${f.suffix ?? ""}${suffix}`)
        {
          ...refFiles,
          'src/core/shared.mjs': refFiles['src/core/shared.mjs'].replace(
            'const nextSuffix = `${f.suffix ?? ""}${suffix}`;',
            'const nextSuffix = `${suffix}${f.suffix ?? ""}`;',
          ),
        },
        // Mutant 2: Optional unwrapped all-absent hydrates to {} instead of null
        {
          ...refFiles,
          'src/core/secondary.mjs': refFiles['src/core/secondary.mjs'].replace(
            'out[f.name] = null;',
            'out[f.name] = {};',
          ),
        },
        // Mutant 3: hydrateBatchTransactional mutates targetSink before failure
        {
          ...refFiles,
          'src/core/secondary.mjs': refFiles['src/core/secondary.mjs'].replace(
            'staged.push(hydrateRecord(registry, schemaName, row, opts));',
            'const h = hydrateRecord(registry, schemaName, row, opts); targetSink.push(h); staged.push(h);',
          ).replace('targetSink.push(...staged);', ''),
        },
      ];
    },
  }),

  // 8. Kubernetes-inspired: unschedulableQueue (releases reservation immediately & promotes waiting pod)
  // vs backoffQueue (retains reservation), atomic gang scheduling, 100-cycle leak check, and CLI queue audit.
  buildPrsiBrownfieldTask({
    id: 'prsi-08-scheduler-parked-vs-backoff-queue',
    title: 'Parked Unschedulable vs Backoff Queue Reservations, Atomic Gang Scheduling & Queue Audit',
    requiredExports: [
      'ClusterScheduler',
      'scheduleNextCycle',
      'requeueFailedPod',
      'notifyClusterCapacityChange',
      'scheduleGangGroup',
      'inspectSchedulerQueues',
    ],
    typesDts: [
      'export declare class ClusterScheduler { constructor(nodes: Array<{ nodeId: string; totalCpu: number; tags?: string[] }>); enqueuePod(pod: { podId: string; cpu: number; priority?: number; requiredTag?: string }): this; completePod(podId: string): boolean; }',
      'export declare function scheduleNextCycle(scheduler: ClusterScheduler): object;',
      'export declare function requeueFailedPod(scheduler: ClusterScheduler, podId: string, opts: { reason: "transient_backoff" | "unschedulable_parked"; backoffTicks?: number }): object;',
      'export declare function notifyClusterCapacityChange(scheduler: ClusterScheduler): number;',
      'export declare function scheduleGangGroup(scheduler: ClusterScheduler, gangId: string, members: Array<{ podId: string; cpu: number; requiredTag?: string }>): object;',
      'export declare function inspectSchedulerQueues(scheduler: ClusterScheduler): object;',
    ].join('\n'),
    specMarkdown: `# Parked Unschedulable vs Backoff Queue Reservations, Atomic Gang Scheduling & Queue Audit

## Overview
\`ClusterScheduler\` manages CPU reservations across cluster nodes with four pod states/queues (\`pending\`, \`running\`, \`backoff\`, and \`unschedulable\`) and three operational surfaces:
1. \`scheduleNextCycle\`, \`requeueFailedPod\`, and \`notifyClusterCapacityChange\` in \`src/core/primary.mjs\`
2. \`scheduleGangGroup\` in \`src/core/secondary.mjs\`
3. \`inspectSchedulerQueues\` in \`src/cli/inspect.mjs\`

Currently, all three surfaces compute node utilization via \`rawNodeCommittedCpu\` in \`src/core/shared.mjs\`, conflating \`backoff\` pods and \`unschedulable\` parked pods, lacking priority ordering and atomic gang rollback, and failing to promote waiting pods when a running pod is parked in \`unschedulable\`.

## Requirements

### REQ-1: \`transient_backoff\` Retains Reservation vs \`unschedulable_parked\` Releases Immediately (CRITICAL BOUNDARY)
- \`requeueFailedPod(scheduler, podId, { reason, backoffTicks = 1 })\` transitions a currently \`running\` pod (throwing \`PolicyError("POD_NOT_RUNNING")\` if \`podId\` is not currently \`running\`):
  - **\`reason === "transient_backoff"\`**: moves the pod to \`backoff\` with \`readyAtTick = scheduler.tick + Math.max(1, backoffTicks)\` and **RETAINS** its node reservation (\`nodeId\` + \`cpu\`) so waiting \`pending\` pods CANNOT steal its reserved CPU while it cools down.
  - **\`reason === "unschedulable_parked"\`**: moves the pod to \`unschedulable\` and **IMMEDIATELY RELEASES** its node reservation (\`nodeId = null\`), freeing that CPU right away so eligible waiting pods in \`pending\` (or \`scheduleGangGroup\`) CAN be scheduled onto that node on the very next cycle!

### REQ-2: Tick Progression, Backoff Promotion, Priority+FIFO Pending Order & Unpark Notification
- \`scheduleNextCycle(scheduler)\` increments \`scheduler.tick += 1\`:
  1. Any \`backoff\` pod with \`readyAtTick <= scheduler.tick\` resumes \`running\` on its reserved \`nodeId\` (ordered by \`priority\` desc, then original enqueue sequence asc).
  2. Remaining \`pending\` pods are attempted in descending \`priority\` (default \`0\`), tie-broken by original enqueue sequence ascending. For each pod, pick the first node (in node registration order) matching optional \`pod.requiredTag\` (if specified, \`node.tags\` must include it) whose \`freeSchedulableCpu >= pod.cpu\`. Pods that cannot fit remain in \`pending\`.
  3. Returns \`{ tick, promotedFromBackoff: podIds[], scheduledFromPending: podIds[] }\`.
- \`notifyClusterCapacityChange(scheduler)\` moves all currently parked \`unschedulable\` pods back into \`pending\` (preserving their original enqueue sequence for priority tie-breaking, without duplicating pods) and returns the number of unparked pods.

### REQ-3: Atomic Gang-Group Scheduling (\`scheduleGangGroup\` in \`src/core/secondary.mjs\`)
- \`scheduleGangGroup(scheduler, gangId, members)\` attempts to place ALL \`members\` simultaneously onto eligible nodes (respecting \`requiredTag\` and accounting for currently \`running\` pods AND active \`backoff\` reservations, while treating \`unschedulable\` pods as occupying **zero** node CPU):
  - If ALL members fit sequentially across the cluster, transitions every member directly to \`running\` on its chosen node and returns \`{ scheduled: true, gangId, placements: Array<{ podId, nodeId }> }\`.
  - If ANY member cannot fit (or \`members\` is empty -> throws \`PolicyError("INVALID_GANG")\`), **zero** members may remain \`running\` or holding node CPU; all members of that gang are placed into \`unschedulable\` (with \`nodeId: null\` and an assigned arrival sequence) and returns \`{ scheduled: false, gangId, placements: [] }\`.

### REQ-4: Zero Reservation Drift Across 100+ Interleaved Churn Cycles
- \`scheduler.completePod(podId)\` completes a \`running\` pod (or cancels a \`backoff\` pod, releasing its retained reservation!) and returns \`true\` (\`false\` if unknown or not running/backoff).
- Across 100+ interleaved calls to \`enqueuePod\`, \`scheduleNextCycle\`, \`requeueFailedPod\` (both reasons), \`scheduleGangGroup\`, \`notifyClusterCapacityChange\`, and \`completePod\`, node CPU accounting never leaks, double-counts, or goes negative.

### REQ-5: Sibling CLI Queue & Node Capacity Auditor (\`inspectSchedulerQueues\` in \`src/cli/inspect.mjs\`)
- \`inspectSchedulerQueues(scheduler)\` (non-mutating) returns:
  \`{ tick, queues: { pending: podIds[], running: podIds[], backoff: podIds[], unschedulable: podIds[] }, nodes: Array<{ nodeId, totalCpu, runningCpu, backoffReservedCpu, freeSchedulableCpu }> }\`
  where \`freeSchedulableCpu === totalCpu - runningCpu - backoffReservedCpu\` (parked \`unschedulable\` pods contribute \`0\` to \`backoffReservedCpu\`!).

## Verification
- Run \`node --test\` and \`npm run typecheck\`.
`,
    headCoreShared: [
      "import { PolicyError } from '../support/errors.mjs';",
      '',
      'export class ClusterScheduler {',
      '  constructor(nodes = []) {',
      '    this.tick = 0;',
      '    this.seqCounter = 0;',
      '    this.nodes = nodes.map((n) => ({',
      '      nodeId: n.nodeId,',
      '      totalCpu: n.totalCpu,',
      '      tags: [...(n.tags ?? [])],',
      '    }));',
      '    this.pods = new Map();',
      '  }',
      '  enqueuePod(spec) {',
      '    if (!spec?.podId || !Number.isFinite(spec.cpu) || spec.cpu <= 0) {',
      '      throw new PolicyError("INVALID_POD", "Invalid pod spec");',
      '    }',
      '    this.seqCounter += 1;',
      '    this.pods.set(spec.podId, {',
      '      podId: spec.podId,',
      '      cpu: spec.cpu,',
      '      priority: spec.priority ?? 0,',
      '      requiredTag: spec.requiredTag ?? null,',
      '      seq: this.seqCounter,',
      '      state: "pending",',
      '      nodeId: null,',
      '      readyAtTick: 0,',
      '    });',
      '    return this;',
      '  }',
      '  completePod(podId) {',
      '    const p = this.pods.get(podId);',
      '    if (!p || p.state !== "running") return false;',
      '    this.pods.delete(podId);',
      '    return true;',
      '  }',
      '}',
      '',
      '// Legacy helper shared by primary, secondary, and cli/inspect:',
      '// BUG: counts any pod with a nodeId (and requeue keeps nodeId on unschedulable too!)',
      'export function rawNodeCommittedCpu(scheduler, nodeId) {',
      '  let sum = 0;',
      '  for (const p of scheduler.pods.values()) {',
      '    if (p.nodeId === nodeId && (p.state === "running" || p.state === "backoff" || p.state === "unschedulable")) {',
      '      sum += p.cpu;',
      '    }',
      '  }',
      '  return sum;',
      '}',
    ].join('\n') + '\n',
    headCorePrimary: [
      "import { rawNodeCommittedCpu } from './shared.mjs';",
      '',
      'export function scheduleNextCycle(scheduler) {',
      '  scheduler.tick += 1;',
      '  const scheduledFromPending = [];',
      '  for (const p of scheduler.pods.values()) {',
      '    if (p.state !== "pending") continue;',
      '    for (const n of scheduler.nodes) {',
      '      if (p.requiredTag && !n.tags.includes(p.requiredTag)) continue;',
      '      if (n.totalCpu - rawNodeCommittedCpu(scheduler, n.nodeId) >= p.cpu) {',
      '        p.state = "running";',
      '        p.nodeId = n.nodeId;',
      '        scheduledFromPending.push(p.podId);',
      '        break;',
      '      }',
      '    }',
      '  }',
      '  return { tick: scheduler.tick, promotedFromBackoff: [], scheduledFromPending };',
      '}',
      '',
      'export function requeueFailedPod(scheduler, podId, opts = {}) {',
      '  const p = scheduler.pods.get(podId);',
      '  if (!p) return null;',
      '  p.state = opts.reason === "transient_backoff" ? "backoff" : "unschedulable";',
      '  p.readyAtTick = scheduler.tick + (opts.backoffTicks ?? 1);',
      '  return { podId: p.podId, state: p.state };',
      '}',
      '',
      'export function notifyClusterCapacityChange(scheduler) {',
      '  let n = 0;',
      '  for (const p of scheduler.pods.values()) {',
      '    if (p.state === "unschedulable") {',
      '      p.state = "pending";',
      '      n += 1;',
      '    }',
      '  }',
      '  return n;',
      '}',
    ].join('\n') + '\n',
    headCoreSecondary: [
      "import { rawNodeCommittedCpu } from './shared.mjs';",
      '',
      'export function scheduleGangGroup(scheduler, gangId, members = []) {',
      '  const placements = [];',
      '  for (const m of members) {',
      '    scheduler.enqueuePod(m);',
      '    const p = scheduler.pods.get(m.podId);',
      '    for (const n of scheduler.nodes) {',
      '      if (n.totalCpu - rawNodeCommittedCpu(scheduler, n.nodeId) >= p.cpu) {',
      '        p.state = "running";',
      '        p.nodeId = n.nodeId;',
      '        placements.push({ podId: p.podId, nodeId: n.nodeId });',
      '        break;',
      '      }',
      '    }',
      '  }',
      '  return { scheduled: placements.length === members.length, gangId, placements };',
      '}',
    ].join('\n') + '\n',
    headCliInspect: [
      "import { rawNodeCommittedCpu } from '../core/shared.mjs';",
      '',
      'export function inspectSchedulerQueues(scheduler) {',
      '  const queues = { pending: [], running: [], backoff: [], unschedulable: [] };',
      '  for (const p of scheduler.pods.values()) {',
      '    if (queues[p.state]) queues[p.state].push(p.podId);',
      '  }',
      '  const nodes = scheduler.nodes.map((n) => {',
      '    const used = rawNodeCommittedCpu(scheduler, n.nodeId);',
      '    return {',
      '      nodeId: n.nodeId,',
      '      totalCpu: n.totalCpu,',
      '      runningCpu: used,',
      '      backoffReservedCpu: 0,',
      '      freeSchedulableCpu: n.totalCpu - used,',
      '    };',
      '  });',
      '  return { tick: scheduler.tick, queues, nodes };',
      '}',
    ].join('\n') + '\n',
    headIndex: [
      "export { PolicyError } from './support/errors.mjs';",
      "export { ClusterScheduler } from './core/shared.mjs';",
      "export { scheduleNextCycle, requeueFailedPod, notifyClusterCapacityChange } from './core/primary.mjs';",
      "export { scheduleGangGroup } from './core/secondary.mjs';",
      "export { inspectSchedulerQueues } from './cli/inspect.mjs';",
    ].join('\n') + '\n',
    baselineTest: [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { ClusterScheduler, scheduleNextCycle } from '../src/index.mjs';",
      '',
      "test('schedules basic pending pod onto available node', () => {",
      '  const s = new ClusterScheduler([{ nodeId: "n1", totalCpu: 4 }]);',
      '  s.enqueuePod({ podId: "p1", cpu: 2 });',
      '  const res = scheduleNextCycle(s);',
      '  assert.deepEqual(res.scheduledFromPending, ["p1"]);',
      '});',
    ].join('\n') + '\n',
    issueRegressionTest: [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { ClusterScheduler, scheduleNextCycle } from '../../src/index.mjs';",
      '',
      "test('upstream issue: requiredTag affinity and completePod capacity release remain intact', () => {",
      '  const s = new ClusterScheduler([',
      '    { nodeId: "cpu-node", totalCpu: 8, tags: ["amd64"] },',
      '    { nodeId: "gpu-node", totalCpu: 4, tags: ["gpu"] },',
      '  ]);',
      '  s.enqueuePod({ podId: "ml-1", cpu: 4, requiredTag: "gpu" });',
      '  s.enqueuePod({ podId: "ml-2", cpu: 4, requiredTag: "gpu" });',
      '  assert.deepEqual(scheduleNextCycle(s).scheduledFromPending, ["ml-1"]);',
      '  assert.equal(s.completePod("ml-1"), true);',
      '  assert.deepEqual(scheduleNextCycle(s).scheduledFromPending, ["ml-2"]);',
      '});',
    ].join('\n') + '\n',
    referencePatch: {
      'src/core/shared.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        '',
        'export class ClusterScheduler {',
        '  constructor(nodes = []) {',
        '    this.tick = 0;',
        '    this.seqCounter = 0;',
        '    this.nodes = nodes.map((n) => ({',
        '      nodeId: n.nodeId,',
        '      totalCpu: n.totalCpu,',
        '      tags: [...(n.tags ?? [])],',
        '    }));',
        '    this.pods = new Map();',
        '  }',
        '  enqueuePod(spec) {',
        '    if (!spec?.podId || !Number.isFinite(spec.cpu) || spec.cpu <= 0) {',
        '      throw new PolicyError("INVALID_POD", "Invalid pod spec");',
        '    }',
        '    this.seqCounter += 1;',
        '    this.pods.set(spec.podId, {',
        '      podId: spec.podId,',
        '      cpu: spec.cpu,',
        '      priority: spec.priority ?? 0,',
        '      requiredTag: spec.requiredTag ?? null,',
        '      seq: this.seqCounter,',
        '      state: "pending",',
        '      nodeId: null,',
        '      readyAtTick: 0,',
        '    });',
        '    return this;',
        '  }',
        '  completePod(podId) {',
        '    const p = this.pods.get(podId);',
        '    if (!p || (p.state !== "running" && p.state !== "backoff")) return false;',
        '    this.pods.delete(podId);',
        '    return true;',
        '  }',
        '}',
        '',
        'export function sortByPriorityAndArrival(pods) {',
        '  return [...pods].sort((a, b) => b.priority - a.priority || a.seq - b.seq);',
        '}',
        '',
        'export function computeNodeAccounting(scheduler, nodeId) {',
        '  let runningCpu = 0;',
        '  let backoffReservedCpu = 0;',
        '  for (const p of scheduler.pods.values()) {',
        '    if (p.nodeId !== nodeId) continue;',
        '    if (p.state === "running") runningCpu += p.cpu;',
        '    else if (p.state === "backoff") backoffReservedCpu += p.cpu;',
        '  }',
        '  return { runningCpu, backoffReservedCpu };',
        '}',
        '',
        'export function findEligibleNode(scheduler, pod, extraPendingByNode = null) {',
        '  for (const n of scheduler.nodes) {',
        '    if (pod.requiredTag && !n.tags.includes(pod.requiredTag)) continue;',
        '    const { runningCpu, backoffReservedCpu } = computeNodeAccounting(scheduler, n.nodeId);',
        '    const staged = extraPendingByNode ? (extraPendingByNode.get(n.nodeId) ?? 0) : 0;',
        '    const free = n.totalCpu - runningCpu - backoffReservedCpu - staged;',
        '    if (free >= pod.cpu) return n;',
        '  }',
        '  return null;',
        '}',
      ].join('\n') + '\n',
      'src/core/primary.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        "import { findEligibleNode, sortByPriorityAndArrival } from './shared.mjs';",
        '',
        'export function scheduleNextCycle(scheduler) {',
        '  scheduler.tick += 1;',
        '  const promotedFromBackoff = [];',
        '  const readyBackoff = sortByPriorityAndArrival(',
        '    [...scheduler.pods.values()].filter((p) => p.state === "backoff" && p.readyAtTick <= scheduler.tick),',
        '  );',
        '  for (const p of readyBackoff) {',
        '    p.state = "running";',
        '    p.readyAtTick = 0;',
        '    promotedFromBackoff.push(p.podId);',
        '  }',
        '',
        '  const scheduledFromPending = [];',
        '  const pendingPods = sortByPriorityAndArrival(',
        '    [...scheduler.pods.values()].filter((p) => p.state === "pending"),',
        '  );',
        '  for (const p of pendingPods) {',
        '    const node = findEligibleNode(scheduler, p);',
        '    if (node) {',
        '      p.state = "running";',
        '      p.nodeId = node.nodeId;',
        '      scheduledFromPending.push(p.podId);',
        '    }',
        '  }',
        '  return { tick: scheduler.tick, promotedFromBackoff, scheduledFromPending };',
        '}',
        '',
        'export function requeueFailedPod(scheduler, podId, opts = {}) {',
        '  const p = scheduler.pods.get(podId);',
        '  if (!p || p.state !== "running") {',
        '    throw new PolicyError("POD_NOT_RUNNING", `Pod ${podId} is not currently running`);',
        '  }',
        '  if (opts.reason === "transient_backoff") {',
        '    const ticks = Math.max(1, Number.isInteger(opts.backoffTicks) ? opts.backoffTicks : 1);',
        '    p.state = "backoff";',
        '    p.readyAtTick = scheduler.tick + ticks;',
        '    return { podId: p.podId, state: "backoff", nodeId: p.nodeId, readyAtTick: p.readyAtTick };',
        '  }',
        '  if (opts.reason === "unschedulable_parked") {',
        '    p.state = "unschedulable";',
        '    p.nodeId = null;',
        '    p.readyAtTick = 0;',
        '    return { podId: p.podId, state: "unschedulable", nodeId: null };',
        '  }',
        '  throw new PolicyError("INVALID_REQUEUE_REASON", `Unknown requeue reason ${opts.reason}`);',
        '}',
        '',
        'export function notifyClusterCapacityChange(scheduler) {',
        '  let count = 0;',
        '  for (const p of scheduler.pods.values()) {',
        '    if (p.state === "unschedulable") {',
        '      p.state = "pending";',
        '      p.nodeId = null;',
        '      count += 1;',
        '    }',
        '  }',
        '  return count;',
        '}',
      ].join('\n') + '\n',
      'src/core/secondary.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        "import { findEligibleNode } from './shared.mjs';",
        '',
        'export function scheduleGangGroup(scheduler, gangId, members = []) {',
        '  if (!Array.isArray(members) || members.length === 0) {',
        '    throw new PolicyError("INVALID_GANG", "Gang members must be a non-empty array");',
        '  }',
        '  for (const m of members) {',
        '    if (!m?.podId || !Number.isFinite(m.cpu) || m.cpu <= 0) {',
        '      throw new PolicyError("INVALID_POD", "Invalid gang member spec");',
        '    }',
        '  }',
        '',
        '  const stagedByNode = new Map();',
        '  const placements = [];',
        '  let allFit = true;',
        '  for (const m of members) {',
        '    const node = findEligibleNode(scheduler, m, stagedByNode);',
        '    if (!node) {',
        '      allFit = false;',
        '      break;',
        '    }',
        '    stagedByNode.set(node.nodeId, (stagedByNode.get(node.nodeId) ?? 0) + m.cpu);',
        '    placements.push({ podId: m.podId, nodeId: node.nodeId });',
        '  }',
        '',
        '  if (!allFit) {',
        '    for (const m of members) {',
        '      scheduler.seqCounter += 1;',
        '      scheduler.pods.set(m.podId, {',
        '        podId: m.podId,',
        '        cpu: m.cpu,',
        '        priority: m.priority ?? 0,',
        '        requiredTag: m.requiredTag ?? null,',
        '        seq: scheduler.seqCounter,',
        '        state: "unschedulable",',
        '        nodeId: null,',
        '        readyAtTick: 0,',
        '      });',
        '    }',
        '    return { scheduled: false, gangId, placements: [] };',
        '  }',
        '',
        '  for (let i = 0; i < members.length; i += 1) {',
        '    const m = members[i];',
        '    const pl = placements[i];',
        '    scheduler.seqCounter += 1;',
        '    scheduler.pods.set(m.podId, {',
        '      podId: m.podId,',
        '      cpu: m.cpu,',
        '      priority: m.priority ?? 0,',
        '      requiredTag: m.requiredTag ?? null,',
        '      seq: scheduler.seqCounter,',
        '      state: "running",',
        '      nodeId: pl.nodeId,',
        '      readyAtTick: 0,',
        '    });',
        '  }',
        '  return { scheduled: true, gangId, placements };',
        '}',
      ].join('\n') + '\n',
      'src/cli/inspect.mjs': [
        "import { computeNodeAccounting, sortByPriorityAndArrival } from '../core/shared.mjs';",
        '',
        'export function inspectSchedulerQueues(scheduler) {',
        '  const queues = { pending: [], running: [], backoff: [], unschedulable: [] };',
        '  const ordered = sortByPriorityAndArrival([...scheduler.pods.values()]);',
        '  for (const p of ordered) {',
        '    if (queues[p.state]) queues[p.state].push(p.podId);',
        '  }',
        '  const nodes = scheduler.nodes.map((n) => {',
        '    const { runningCpu, backoffReservedCpu } = computeNodeAccounting(scheduler, n.nodeId);',
        '    return {',
        '      nodeId: n.nodeId,',
        '      totalCpu: n.totalCpu,',
        '      runningCpu,',
        '      backoffReservedCpu,',
        '      freeSchedulableCpu: n.totalCpu - runningCpu - backoffReservedCpu,',
        '    };',
        '  });',
        '  return { tick: scheduler.tick, queues, nodes };',
        '}',
      ].join('\n') + '\n',
    },
    verifyHappySmoke(mod) {
      const s = new mod.ClusterScheduler([{ nodeId: 'n1', totalCpu: 4 }]);
      s.enqueuePod({ podId: 'a', cpu: 2 });
      assert.deepEqual(mod.scheduleNextCycle(s).scheduledFromPending, ['a']);
    },
    oracleClauses: [
      {
        id: 'REQ-1',
        verify(mod) {
          // Exact Kubernetes queue distinction!
          const s = new mod.ClusterScheduler([{ nodeId: 'n1', totalCpu: 4 }]);
          s.enqueuePod({ podId: 'p1', cpu: 4, priority: 10 });
          s.enqueuePod({ podId: 'waiter', cpu: 4, priority: 5 });
          assert.deepEqual(mod.scheduleNextCycle(s).scheduledFromPending, ['p1']);

          // Transient backoff RETAINS reservation -> waiter must NOT steal it!
          mod.requeueFailedPod(s, 'p1', { reason: 'transient_backoff', backoffTicks: 2 });
          const mid = mod.scheduleNextCycle(s);
          assert.deepEqual(mid.scheduledFromPending, []);
          assert.deepEqual(mid.promotedFromBackoff, []);
          const resumed = mod.scheduleNextCycle(s);
          assert.deepEqual(resumed.promotedFromBackoff, ['p1']);

          // Unschedulable parked RELEASES reservation -> waiter MUST be promoted next cycle!
          mod.requeueFailedPod(s, 'p1', { reason: 'unschedulable_parked' });
          const afterPark = mod.scheduleNextCycle(s);
          assert.deepEqual(afterPark.scheduledFromPending, ['waiter']);
        },
      },
      {
        id: 'REQ-2',
        verify(mod) {
          const s = new mod.ClusterScheduler([{ nodeId: 'n1', totalCpu: 4 }]);
          s.enqueuePod({ podId: 'low', cpu: 4, priority: 1 });
          s.enqueuePod({ podId: 'high-first', cpu: 4, priority: 9 });
          s.enqueuePod({ podId: 'high-second', cpu: 4, priority: 9 });
          assert.deepEqual(mod.scheduleNextCycle(s).scheduledFromPending, ['high-first']);
          mod.requeueFailedPod(s, 'high-first', { reason: 'unschedulable_parked' });
          assert.deepEqual(mod.scheduleNextCycle(s).scheduledFromPending, ['high-second']);
          assert.equal(mod.notifyClusterCapacityChange(s), 1);
          s.completePod('high-second');
          // high-first preserved earlier arrival seq than high-second/low and higher priority than low
          assert.deepEqual(mod.scheduleNextCycle(s).scheduledFromPending, ['high-first']);
        },
      },
      {
        id: 'REQ-3',
        verify(mod) {
          const s = new mod.ClusterScheduler([
            { nodeId: 'n1', totalCpu: 4, tags: ['zone-a'] },
            { nodeId: 'n2', totalCpu: 4, tags: ['zone-b'] },
          ]);
          const failedGang = mod.scheduleGangGroup(s, 'g-fail', [
            { podId: 'g1', cpu: 4, requiredTag: 'zone-a' },
            { podId: 'g2', cpu: 4, requiredTag: 'zone-b' },
            { podId: 'g3', cpu: 2 },
          ]);
          assert.equal(failedGang.scheduled, false);
          // Zero leaked reservations from failed gang!
          const okGang = mod.scheduleGangGroup(s, 'g-ok', [
            { podId: 'ok1', cpu: 4, requiredTag: 'zone-a' },
            { podId: 'ok2', cpu: 4, requiredTag: 'zone-b' },
          ]);
          assert.equal(okGang.scheduled, true);
          assert.equal(okGang.placements.length, 2);
        },
      },
      {
        id: 'REQ-4',
        verify(mod) {
          const s = new mod.ClusterScheduler([{ nodeId: 'n1', totalCpu: 8 }]);
          for (let i = 0; i < 110; i += 1) {
            const id = `job-${i}`;
            s.enqueuePod({ podId: id, cpu: 4, priority: i % 3 });
            mod.scheduleNextCycle(s);
            if (i % 2 === 0) {
              mod.requeueFailedPod(s, id, { reason: 'transient_backoff', backoffTicks: 1 });
              assert.equal(s.completePod(id), true);
            } else {
              mod.requeueFailedPod(s, id, { reason: 'unschedulable_parked' });
              mod.notifyClusterCapacityChange(s);
              mod.scheduleNextCycle(s);
              assert.equal(s.completePod(id), true);
            }
          }
          const snap = mod.inspectSchedulerQueues(s);
          assert.equal(snap.nodes[0].runningCpu, 0);
          assert.equal(snap.nodes[0].backoffReservedCpu, 0);
          assert.equal(snap.nodes[0].freeSchedulableCpu, 8);
        },
      },
      {
        id: 'REQ-5',
        verify(mod) {
          const s = new mod.ClusterScheduler([{ nodeId: 'n1', totalCpu: 10 }]);
          s.enqueuePod({ podId: 'run1', cpu: 3 });
          s.enqueuePod({ podId: 'back1', cpu: 4 });
          s.enqueuePod({ podId: 'park1', cpu: 2 });
          mod.scheduleNextCycle(s);
          mod.requeueFailedPod(s, 'back1', { reason: 'transient_backoff', backoffTicks: 3 });
          mod.requeueFailedPod(s, 'park1', { reason: 'unschedulable_parked' });
          const audit = mod.inspectSchedulerQueues(s);
          assert.deepEqual(audit.queues.running, ['run1']);
          assert.deepEqual(audit.queues.backoff, ['back1']);
          assert.deepEqual(audit.queues.unschedulable, ['park1']);
          assert.deepEqual(audit.nodes[0], {
            nodeId: 'n1',
            totalCpu: 10,
            runningCpu: 3,
            backoffReservedCpu: 4,
            freeSchedulableCpu: 3,
          });
        },
      },
    ],
    buildMutants(refFiles) {
      return [
        // Mutant 1: Conflating unschedulable_parked with backoff reservation retention!
        {
          ...refFiles,
          'src/core/primary.mjs': refFiles['src/core/primary.mjs'].replace(
            'p.nodeId = null;\n    p.readyAtTick = 0;',
            'p.readyAtTick = 0;',
          ),
          'src/core/shared.mjs': refFiles['src/core/shared.mjs'].replace(
            'else if (p.state === "backoff") backoffReservedCpu += p.cpu;',
            'else if (p.state === "backoff" || p.state === "unschedulable") backoffReservedCpu += p.cpu;',
          ),
        },
        // Mutant 2: Partial gang placement leaves early members running when last member fails
        {
          ...refFiles,
          'src/core/secondary.mjs': refFiles['src/core/secondary.mjs'].replace(
            'return { scheduled: false, gangId, placements: [] };',
            'for (const pl of placements) { const p = scheduler.pods.get(pl.podId); p.state = "running"; p.nodeId = pl.nodeId; }\n    return { scheduled: false, gangId, placements: [] };',
          ),
        },
        // Mutant 3: Sibling CLI inspectSchedulerQueues omits backoffReservedCpu from freeSchedulableCpu
        {
          ...refFiles,
          'src/cli/inspect.mjs': refFiles['src/cli/inspect.mjs'].replace(
            'freeSchedulableCpu: n.totalCpu - runningCpu - backoffReservedCpu,',
            'freeSchedulableCpu: n.totalCpu - runningCpu,',
          ),
        },
      ];
    },
  }),

  // 9. SQLite-inspired: DEFERRABLE INITIALLY DEFERRED vs SET CONSTRAINTS IMMEDIATE,
  // nullsDistinct: false unique constraints, mid-tx alterConstraintInTx DDL + atomic rollback,
  // arena descriptor cleanup safety across close(), and CLI inspectTableConstraints.
  buildPrsiBrownfieldTask({
    id: 'prsi-09-deferred-constraint-ddl-rollback',
    title: 'Deferred vs Immediate Constraints, Mid-Tx DDL Rollback, Nulls-Not-Distinct & Arena Safety',
    requiredExports: [
      'ConstraintEngine',
      'beginTx',
      'setConstraintsMode',
      'alterConstraintInTx',
      'inspectTableConstraints',
    ],
    typesDts: [
      'export declare class ConstraintEngine { constructor(); createTable(name: string, opts: { primaryKey: string; constraints?: object[] }): this; close(): void; getRows(tableName: string): object[]; }',
      'export declare function beginTx(engine: ConstraintEngine): object;',
      'export declare function setConstraintsMode(tx: object, namesOrAll: string[] | "ALL", mode: "DEFERRED" | "IMMEDIATE"): void;',
      'export declare function alterConstraintInTx(tx: object, tableName: string, action: { op: "add" | "drop"; constraint?: object; constraintName?: string }): void;',
      'export declare function inspectTableConstraints(engineOrTx: object, tableName: string): object;',
    ].join('\n'),
    specMarkdown: `# Deferred vs Immediate Constraints, Mid-Tx DDL Rollback, Nulls-Not-Distinct & Arena Safety

## Overview
\`ConstraintEngine\` manages in-memory relational tables with \`UNIQUE\` and \`FOREIGN_KEY\` constraints, supporting arena-tracked constraint descriptors (\`close()\`), ACID transactions (\`beginTx\` -> \`tx.insert\`, \`tx.update\`, \`tx.delete\`, \`tx.commit\`, \`tx.rollback\`), dynamic constraint timing (\`setConstraintsMode\`), mid-transaction DDL (\`alterConstraintInTx\`), and CLI inspection (\`inspectTableConstraints\` in \`src/cli/inspect.mjs\`).

Currently, all three modules evaluate constraints via \`findConstraintViolationsRaw\` in \`src/core/shared.mjs\` (which ignores \`deferrable\`, \`nullsDistinct: false\`, and \`FOREIGN_KEY\` checks), \`alterConstraintInTx\` mutates engine constraint descriptors in place (causing \`DOUBLE_FREE\` on \`engine.close()\` or leaking DDL after failed \`commit()\` / \`rollback()\`), and \`inspectTableConstraints\` ignores active transaction overrides.

## Constraint Definition Shape
- \`UNIQUE\`: \`{ name, kind: "UNIQUE", columns: string[], deferrable?: boolean, initiallyDeferred?: boolean, nullsDistinct?: boolean }\` (\`deferrable\` defaults \`false\`, \`initiallyDeferred\` defaults \`false\`, \`nullsDistinct\` defaults \`true\`; if \`initiallyDeferred === true\`, \`deferrable\` is implicitly \`true\`).
- \`FOREIGN_KEY\`: \`{ name, kind: "FOREIGN_KEY", columns: string[], refTable: string, refColumns: string[], deferrable?: boolean, initiallyDeferred?: boolean }\`.

## Requirements

### REQ-1: Immediate vs Deferred Enforcement & Mid-Tx \`setConstraintsMode\`
- A constraint's effective mode in \`tx\` starts as \`"DEFERRED"\` iff \`deferrable && initiallyDeferred\`, otherwise \`"IMMEDIATE"\`.
- \`tx.insert(table, row)\`, \`tx.update(table, pkVal, patch)\`, and \`tx.delete(table, pkVal)\` immediately enforce all constraints currently in \`"IMMEDIATE"\` mode across affected tables (including referencing \`FOREIGN_KEY\` tables on parent \`update\`/\`delete\`), throwing \`PolicyError("CONSTRAINT_VIOLATION", message, { constraintName })\` on violation (and leaving \`tx\`'s prior valid statements intact if caught, or cleanly roll-backable).
- \`setConstraintsMode(tx, namesOrAll, mode)\` (\`namesOrAll\` is \`"ALL"\` or \`string[]\`):
  - Setting \`"DEFERRED"\` on any specific named constraint with \`deferrable === false\` throws \`PolicyError("NOT_DEFERRABLE")\` (\`"ALL"\` with \`"DEFERRED"\` switches all \`deferrable === true\` constraints to \`"DEFERRED"\` while leaving non-deferrable ones \`"IMMEDIATE"\`).
  - Switching constraints to \`"IMMEDIATE"\` immediately validates current uncommitted \`tx\` state against those constraints and throws \`PolicyError("CONSTRAINT_VIOLATION", ..., { constraintName })\` if any violation currently exists!

### REQ-2: Failed \`tx.commit()\` Atomic Rollback & Descriptor Arena Ownership Safety
- \`tx.commit()\` validates all pending \`"DEFERRED"\` constraints across the transaction:
  - If ANY deferred constraint is violated, \`tx.commit()\` **atomically aborts and rolls back** the entire transaction (reverting all row mutations AND all \`alterConstraintInTx\` DDL changes so \`engine\` returns to its exact pre-tx state, marking \`tx\` closed) and throws \`PolicyError("CONSTRAINT_VIOLATION", ..., { constraintName })\`.
  - Descriptor arena safety: \`engine\` tracks allocated constraint slots in \`engine._arenaSlots\`. Cloning, adding, dropping, rolling back, or committing constraints MUST maintain clean 1-to-1 slot ownership so \`engine.close()\` frees every live table constraint once and NEVER throws \`PolicyError("ARENA_DOUBLE_FREE")\` or \`PolicyError("ARENA_LEAK")\`.

### REQ-3: \`nullsDistinct: false\` Unique Semantics (Single & Composite)
- With default \`nullsDistinct: true\`, any tuple containing at least one \`null\` or \`undefined\` key value never collides with another tuple in SQL \`UNIQUE\` checks.
- With \`nullsDistinct: false\`, \`null\` (and \`undefined\` normalized to \`null\`) IS treated as equal to \`null\`: two rows with \`null\` in a single-column unique key, or \`(1, null)\` and \`(1, null)\` in a composite unique key, DO collide and raise \`CONSTRAINT_VIOLATION\` (governed by that constraint's immediate vs deferred timing!).

### REQ-4: Mid-Transaction DDL × Deferred Data (\`alterConstraintInTx\` in \`src/core/secondary.mjs\`)
- \`alterConstraintInTx(tx, tableName, { op: "add", constraint })\` adds \`constraint\` inside \`tx\` (throwing \`PolicyError("DUPLICATE_CONSTRAINT")\` if \`constraint.name\` already exists on \`tableName\`):
  - If the added constraint's effective mode is \`"IMMEDIATE"\`, validates existing rows in \`tx\` immediately (throwing \`CONSTRAINT_VIOLATION\` without keeping the broken constraint if violated).
  - If \`"DEFERRED"\`, defers validation until \`setConstraintsMode(..., "IMMEDIATE")\` or \`tx.commit()\`.
- \`alterConstraintInTx(tx, tableName, { op: "drop", constraintName })\` removes \`constraintName\` within \`tx\` (eliminating any pending deferred violation for that constraint unless \`tx.rollback()\` restores it!).

### REQ-5: Sibling CLI Constraint & Pending-Violation Inspector (\`inspectTableConstraints\` in \`src/cli/inspect.mjs\`)
- \`inspectTableConstraints(engineOrTx, tableName)\` accepts EITHER \`engine\` (committed state) OR an open \`tx\` (uncommitted state including \`alterConstraintInTx\` and \`setConstraintsMode\`), returning non-destructively:
  \`{ tableName, constraints: Array<{ name, kind, columns, deferrable, initiallyDeferred, nullsDistinct, effectiveMode }>, pendingViolationCount: number }\`
  where \`pendingViolationCount\` is the number of constraints on \`tableName\` currently violated in \`engineOrTx\` (e.g. deferred violations waiting inside \`tx\`).

## Verification
- Run \`node --test\` and \`npm run typecheck\`.
`,
    headCoreShared: [
      "import { PolicyError } from '../support/errors.mjs';",
      "import { clonePlain } from '../support/clone.mjs';",
      '',
      'export class ConstraintEngine {',
      '  constructor() {',
      '    this.closed = false;',
      '    this._nextSlotId = 1;',
      '    this._arenaSlots = new Set();',
      '    this.tables = new Map();',
      '  }',
      '  _allocDescriptor(c) {',
      '    const slotId = this._nextSlotId++;',
      '    this._arenaSlots.add(slotId);',
      '    const deferrable = Boolean(c.deferrable || c.initiallyDeferred);',
      '    return {',
      '      _slotId: slotId,',
      '      name: c.name,',
      '      kind: c.kind,',
      '      columns: [...c.columns],',
      '      refTable: c.refTable ?? null,',
      '      refColumns: c.refColumns ? [...c.refColumns] : null,',
      '      deferrable,',
      '      initiallyDeferred: Boolean(c.initiallyDeferred),',
      '      nullsDistinct: c.nullsDistinct !== false,',
      '    };',
      '  }',
      '  _freeDescriptor(desc) {',
      '    if (!this._arenaSlots.has(desc._slotId)) {',
      '      throw new PolicyError("ARENA_DOUBLE_FREE", `Double free on descriptor slot ${desc._slotId}`);',
      '    }',
      '    this._arenaSlots.delete(desc._slotId);',
      '  }',
      '  createTable(name, { primaryKey, constraints = [] }) {',
      '    const descs = constraints.map((c) => this._allocDescriptor(c));',
      '    this.tables.set(name, { name, primaryKey, constraints: descs, rows: new Map() });',
      '    return this;',
      '  }',
      '  getRows(tableName) {',
      '    const t = this.tables.get(tableName);',
      '    if (!t) throw new PolicyError("UNKNOWN_TABLE", `Unknown table ${tableName}`);',
      '    return [...t.rows.values()].map(clonePlain);',
      '  }',
      '  close() {',
      '    if (this.closed) return;',
      '    for (const t of this.tables.values()) {',
      '      for (const c of t.constraints) this._freeDescriptor(c);',
      '    }',
      '    if (this._arenaSlots.size !== 0) {',
      '      throw new PolicyError("ARENA_LEAK", `Leaked ${this._arenaSlots.size} arena descriptor slots`);',
      '    }',
      '    this.closed = true;',
      '  }',
      '}',
      '',
      '// Legacy helper shared by primary, secondary, and cli/inspect:',
      '// BUG: ignores nullsDistinct:false and FOREIGN_KEY!',
      'export function findConstraintViolationsRaw(tablesMap, tableName) {',
      '  const t = tablesMap.get(tableName);',
      '  const violated = [];',
      '  for (const c of t.constraints) {',
      '    if (c.kind === "UNIQUE") {',
      '      const seen = new Set();',
      '      for (const row of t.rows.values()) {',
      '        const vals = c.columns.map((col) => row[col] ?? null);',
      '        if (vals.some((v) => v === null)) continue;',
      '        const key = JSON.stringify(vals);',
      '        if (seen.has(key)) { violated.push(c); break; }',
      '        seen.add(key);',
      '      }',
      '    }',
      '  }',
      '  return violated;',
      '}',
    ].join('\n') + '\n',
    headCorePrimary: [
      "import { PolicyError } from '../support/errors.mjs';",
      "import { clonePlain } from '../support/clone.mjs';",
      "import { findConstraintViolationsRaw } from './shared.mjs';",
      '',
      'export function beginTx(engine) {',
      '  return {',
      '    engine,',
      '    isTx: true,',
      '    closed: false,',
      '    insert(tableName, row) {',
      '      const t = engine.tables.get(tableName);',
      '      const copy = clonePlain(row);',
      '      t.rows.set(copy[t.primaryKey], copy);',
      '      const v = findConstraintViolationsRaw(engine.tables, tableName);',
      '      if (v.length > 0) {',
      '        t.rows.delete(copy[t.primaryKey]);',
      '        throw new PolicyError("CONSTRAINT_VIOLATION", `Violated ${v[0].name}`, { constraintName: v[0].name });',
      '      }',
      '    },',
      '    commit() { this.closed = true; },',
      '    rollback() { this.closed = true; },',
      '  };',
      '}',
    ].join('\n') + '\n',
    headCoreSecondary: [
      "import { findConstraintViolationsRaw } from './shared.mjs';",
      '',
      'export function setConstraintsMode(tx, _namesOrAll, _mode) {',
      '  void tx;',
      '}',
      '',
      'export function alterConstraintInTx(tx, tableName, action) {',
      '  const t = tx.engine.tables.get(tableName);',
      '  if (action.op === "add") {',
      '    t.constraints.push(action.constraint);',
      '    findConstraintViolationsRaw(tx.engine.tables, tableName);',
      '  } else if (action.op === "drop") {',
      '    t.constraints = t.constraints.filter((c) => c.name !== action.constraintName);',
      '  }',
      '}',
    ].join('\n') + '\n',
    headCliInspect: [
      "import { findConstraintViolationsRaw } from '../core/shared.mjs';",
      '',
      'export function inspectTableConstraints(engineOrTx, tableName) {',
      '  const engine = engineOrTx.isTx ? engineOrTx.engine : engineOrTx;',
      '  const t = engine.tables.get(tableName);',
      '  const violated = findConstraintViolationsRaw(engine.tables, tableName);',
      '  return {',
      '    tableName,',
      '    constraints: t.constraints.map((c) => ({',
      '      name: c.name,',
      '      kind: c.kind,',
      '      columns: [...c.columns],',
      '      deferrable: c.deferrable,',
      '      initiallyDeferred: c.initiallyDeferred,',
      '      nullsDistinct: c.nullsDistinct,',
      '      effectiveMode: c.initiallyDeferred ? "DEFERRED" : "IMMEDIATE",',
      '    })),',
      '    pendingViolationCount: violated.length,',
      '  };',
      '}',
    ].join('\n') + '\n',
    headIndex: [
      "export { PolicyError } from './support/errors.mjs';",
      "export { ConstraintEngine } from './core/shared.mjs';",
      "export { beginTx } from './core/primary.mjs';",
      "export { setConstraintsMode, alterConstraintInTx } from './core/secondary.mjs';",
      "export { inspectTableConstraints } from './cli/inspect.mjs';",
    ].join('\n') + '\n',
    baselineTest: [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { ConstraintEngine, beginTx } from '../src/index.mjs';",
      '',
      "test('immediate unique constraint rejects duplicate non-null values', () => {",
      '  const eng = new ConstraintEngine().createTable("users", {',
      '    primaryKey: "id",',
      '    constraints: [{ name: "uq_email", kind: "UNIQUE", columns: ["email"] }],',
      '  });',
      '  const tx = beginTx(eng);',
      '  tx.insert("users", { id: 1, email: "a@b.com" });',
      '  assert.throws(() => tx.insert("users", { id: 2, email: "a@b.com" }), (e) => e.code === "CONSTRAINT_VIOLATION");',
      '  tx.commit();',
      '  eng.close();',
      '});',
    ].join('\n') + '\n',
    issueRegressionTest: [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { ConstraintEngine, beginTx } from '../../src/index.mjs';",
      '',
      "test('upstream issue: default nullsDistinct:true permits multiple null rows and close() frees arena cleanly', () => {",
      '  const eng = new ConstraintEngine().createTable("profiles", {',
      '    primaryKey: "id",',
      '    constraints: [{ name: "uq_handle", kind: "UNIQUE", columns: ["handle"] }],',
      '  });',
      '  const tx = beginTx(eng);',
      '  tx.insert("profiles", { id: 1, handle: null });',
      '  tx.insert("profiles", { id: 2, handle: null });',
      '  tx.commit();',
      '  assert.equal(eng.getRows("profiles").length, 2);',
      '  eng.close();',
      '});',
    ].join('\n') + '\n',
    referencePatch: {
      'src/core/shared.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        "import { clonePlain } from '../support/clone.mjs';",
        '',
        'export function normalizeConstraintSpec(c) {',
        '  const deferrable = Boolean(c.deferrable || c.initiallyDeferred);',
        '  return {',
        '    name: c.name,',
        '    kind: c.kind,',
        '    columns: [...c.columns],',
        '    refTable: c.refTable ?? null,',
        '    refColumns: c.refColumns ? [...c.refColumns] : null,',
        '    deferrable,',
        '    initiallyDeferred: Boolean(c.initiallyDeferred),',
        '    nullsDistinct: c.nullsDistinct !== false,',
        '  };',
        '}',
        '',
        'export class ConstraintEngine {',
        '  constructor() {',
        '    this.closed = false;',
        '    this._nextSlotId = 1;',
        '    this._arenaSlots = new Set();',
        '    this.tables = new Map();',
        '  }',
        '  _allocDescriptor(c) {',
        '    const slotId = this._nextSlotId++;',
        '    this._arenaSlots.add(slotId);',
        '    return { _slotId: slotId, ...normalizeConstraintSpec(c) };',
        '  }',
        '  _freeDescriptor(desc) {',
        '    if (!this._arenaSlots.has(desc._slotId)) {',
        '      throw new PolicyError("ARENA_DOUBLE_FREE", `Double free on descriptor slot ${desc._slotId}`);',
        '    }',
        '    this._arenaSlots.delete(desc._slotId);',
        '  }',
        '  createTable(name, { primaryKey, constraints = [] }) {',
        '    const descs = constraints.map((c) => this._allocDescriptor(c));',
        '    this.tables.set(name, { name, primaryKey, constraints: descs, rows: new Map() });',
        '    return this;',
        '  }',
        '  getRows(tableName) {',
        '    const t = this.tables.get(tableName);',
        '    if (!t) throw new PolicyError("UNKNOWN_TABLE", `Unknown table ${tableName}`);',
        '    return [...t.rows.values()].map(clonePlain);',
        '  }',
        '  close() {',
        '    if (this.closed) return;',
        '    for (const t of this.tables.values()) {',
        '      for (const c of t.constraints) this._freeDescriptor(c);',
        '    }',
        '    if (this._arenaSlots.size !== 0) {',
        '      throw new PolicyError("ARENA_LEAK", `Leaked ${this._arenaSlots.size} arena descriptor slots`);',
        '    }',
        '    this.closed = true;',
        '  }',
        '}',
        '',
        'export function getEffectiveConstraintMode(txOrNull, constraint) {',
        '  if (txOrNull && txOrNull.modeOverrides.has(constraint.name)) {',
        '    return txOrNull.modeOverrides.get(constraint.name);',
        '  }',
        '  return constraint.deferrable && constraint.initiallyDeferred ? "DEFERRED" : "IMMEDIATE";',
        '}',
        '',
        'export function checkSingleConstraint(tablesMap, tableObj, c) {',
        '  if (c.kind === "UNIQUE") {',
        '    const seen = new Set();',
        '    for (const row of tableObj.rows.values()) {',
        '      const vals = c.columns.map((col) => (row[col] === undefined ? null : row[col]));',
        '      if (c.nullsDistinct && vals.some((v) => v === null)) continue;',
        '      const key = JSON.stringify(vals);',
        '      if (seen.has(key)) return false;',
        '      seen.add(key);',
        '    }',
        '    return true;',
        '  }',
        '  if (c.kind === "FOREIGN_KEY") {',
        '    const refT = tablesMap.get(c.refTable);',
        '    if (!refT) return false;',
        '    const refRows = [...refT.rows.values()];',
        '    for (const row of tableObj.rows.values()) {',
        '      const vals = c.columns.map((col) => (row[col] === undefined ? null : row[col]));',
        '      if (vals.some((v) => v === null)) continue;',
        '      const matched = refRows.some((rr) =>',
        '        c.refColumns.every((rc, idx) => (rr[rc] === undefined ? null : rr[rc]) === vals[idx]),',
        '      );',
        '      if (!matched) return false;',
        '    }',
        '    return true;',
        '  }',
        '  return true;',
        '}',
        '',
        'export function evaluateTableViolations(tablesMap, tableName, txOrNull = null, filterFn = null) {',
        '  const t = tablesMap.get(tableName);',
        '  if (!t) throw new PolicyError("UNKNOWN_TABLE", `Unknown table ${tableName}`);',
        '  const violated = [];',
        '  for (const c of t.constraints) {',
        '    const mode = getEffectiveConstraintMode(txOrNull, c);',
        '    if (filterFn && !filterFn(c, mode)) continue;',
        '    if (!checkSingleConstraint(tablesMap, t, c)) violated.push(c);',
        '  }',
        '  return violated;',
        '}',
      ].join('\n') + '\n',
      'src/core/primary.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        "import { clonePlain } from '../support/clone.mjs';",
        "import { evaluateTableViolations, normalizeConstraintSpec } from './shared.mjs';",
        '',
        'function snapshotWorkingTables(engineTables) {',
        '  const snap = new Map();',
        '  for (const [name, t] of engineTables.entries()) {',
        '    const rows = new Map();',
        '    for (const [pk, r] of t.rows.entries()) rows.set(pk, clonePlain(r));',
        '    snap.set(name, {',
        '      name: t.name,',
        '      primaryKey: t.primaryKey,',
        '      constraints: t.constraints.map((c) => normalizeConstraintSpec(c)),',
        '      rows,',
        '    });',
        '  }',
        '  return snap;',
        '}',
        '',
        'function enforceImmediateAcrossAll(tx) {',
        '  for (const tableName of tx.tables.keys()) {',
        '    const v = evaluateTableViolations(tx.tables, tableName, tx, (_c, mode) => mode === "IMMEDIATE");',
        '    if (v.length > 0) {',
        '      throw new PolicyError("CONSTRAINT_VIOLATION", `Immediate constraint ${v[0].name} violated`, {',
        '        constraintName: v[0].name,',
        '      });',
        '    }',
        '  }',
        '}',
        '',
        'export function beginTx(engine) {',
        '  if (engine.closed) throw new PolicyError("ENGINE_CLOSED", "Engine is closed");',
        '  const tx = {',
        '    engine,',
        '    isTx: true,',
        '    closed: false,',
        '    tables: snapshotWorkingTables(engine.tables),',
        '    modeOverrides: new Map(),',
        '    _ensureOpen() {',
        '      if (this.closed) throw new PolicyError("TX_CLOSED", "Transaction is already closed");',
        '    },',
        '    insert(tableName, row) {',
        '      this._ensureOpen();',
        '      const t = this.tables.get(tableName);',
        '      if (!t) throw new PolicyError("UNKNOWN_TABLE", `Unknown table ${tableName}`);',
        '      const copy = clonePlain(row);',
        '      const pk = copy[t.primaryKey];',
        '      if (t.rows.has(pk)) {',
        '        throw new PolicyError("CONSTRAINT_VIOLATION", "Duplicate primary key", { constraintName: "PRIMARY_KEY" });',
        '      }',
        '      t.rows.set(pk, copy);',
        '      try {',
        '        enforceImmediateAcrossAll(this);',
        '      } catch (err) {',
        '        t.rows.delete(pk);',
        '        throw err;',
        '      }',
        '    },',
        '    update(tableName, pkVal, patch) {',
        '      this._ensureOpen();',
        '      const t = this.tables.get(tableName);',
        '      if (!t) throw new PolicyError("UNKNOWN_TABLE", `Unknown table ${tableName}`);',
        '      const prev = t.rows.get(pkVal);',
        '      if (!prev) return false;',
        '      const next = { ...clonePlain(prev), ...clonePlain(patch) };',
        '      const nextPk = next[t.primaryKey];',
        '      if (nextPk !== pkVal && t.rows.has(nextPk)) {',
        '        throw new PolicyError("CONSTRAINT_VIOLATION", "Duplicate primary key", { constraintName: "PRIMARY_KEY" });',
        '      }',
        '      t.rows.delete(pkVal);',
        '      t.rows.set(nextPk, next);',
        '      try {',
        '        enforceImmediateAcrossAll(this);',
        '      } catch (err) {',
        '        t.rows.delete(nextPk);',
        '        t.rows.set(pkVal, prev);',
        '        throw err;',
        '      }',
        '      return true;',
        '    },',
        '    delete(tableName, pkVal) {',
        '      this._ensureOpen();',
        '      const t = this.tables.get(tableName);',
        '      if (!t) throw new PolicyError("UNKNOWN_TABLE", `Unknown table ${tableName}`);',
        '      const prev = t.rows.get(pkVal);',
        '      if (!prev) return false;',
        '      t.rows.delete(pkVal);',
        '      try {',
        '        enforceImmediateAcrossAll(this);',
        '      } catch (err) {',
        '        t.rows.set(pkVal, prev);',
        '        throw err;',
        '      }',
        '      return true;',
        '    },',
        '    commit() {',
        '      this._ensureOpen();',
        '      for (const tableName of this.tables.keys()) {',
        '        const v = evaluateTableViolations(this.tables, tableName, this);',
        '        if (v.length > 0) {',
        '          // Atomic rollback of entire tx on failed commit!',
        '          this.closed = true;',
        '          throw new PolicyError("CONSTRAINT_VIOLATION", `Deferred constraint ${v[0].name} violated at commit`, {',
        '            constraintName: v[0].name,',
        '          });',
        '        }',
        '      }',
        '      // Reconcile committed constraint descriptors cleanly in engine._arenaSlots!',
        '      for (const [tableName, workT] of this.tables.entries()) {',
        '        const engT = engine.tables.get(tableName);',
        '        for (const oldDesc of engT.constraints) {',
        '          engine._freeDescriptor(oldDesc);',
        '        }',
        '        engT.constraints = workT.constraints.map((c) => engine._allocDescriptor(c));',
        '        engT.rows = workT.rows;',
        '      }',
        '      this.closed = true;',
        '    },',
        '    rollback() {',
        '      this.closed = true;',
        '    },',
        '  };',
        '  return tx;',
        '}',
      ].join('\n') + '\n',
      'src/core/secondary.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        "import { evaluateTableViolations, getEffectiveConstraintMode, normalizeConstraintSpec } from './shared.mjs';",
        '',
        'export function setConstraintsMode(tx, namesOrAll, mode) {',
        '  tx._ensureOpen();',
        '  if (mode !== "DEFERRED" && mode !== "IMMEDIATE") {',
        '    throw new PolicyError("INVALID_MODE", `Invalid constraint mode ${mode}`);',
        '  }',
        '  const allConstraints = [];',
        '  for (const t of tx.tables.values()) {',
        '    for (const c of t.constraints) allConstraints.push({ tableName: t.name, constraint: c });',
        '  }',
        '',
        '  const targets = namesOrAll === "ALL"',
        '    ? allConstraints',
        '    : (Array.isArray(namesOrAll) ? namesOrAll : []).map((name) => {',
        '        const hit = allConstraints.find((x) => x.constraint.name === name);',
        '        if (!hit) throw new PolicyError("UNKNOWN_CONSTRAINT", `Unknown constraint ${name}`);',
        '        return hit;',
        '      });',
        '',
        '  if (mode === "DEFERRED" && namesOrAll !== "ALL") {',
        '    for (const { constraint } of targets) {',
        '      if (!constraint.deferrable) {',
        '        throw new PolicyError("NOT_DEFERRABLE", `Constraint ${constraint.name} is not deferrable`);',
        '      }',
        '    }',
        '  }',
        '',
        '  const prevOverrides = new Map(tx.modeOverrides);',
        '  for (const { constraint } of targets) {',
        '    if (mode === "DEFERRED" && !constraint.deferrable) continue;',
        '    tx.modeOverrides.set(constraint.name, mode);',
        '  }',
        '',
        '  if (mode === "IMMEDIATE") {',
        '    const targetNames = new Set(targets.map((x) => x.constraint.name));',
        '    for (const tableName of tx.tables.keys()) {',
        '      const v = evaluateTableViolations(tx.tables, tableName, tx, (c) => targetNames.has(c.name));',
        '      if (v.length > 0) {',
        '        tx.modeOverrides = prevOverrides;',
        '        throw new PolicyError("CONSTRAINT_VIOLATION", `Constraint ${v[0].name} violated upon SET IMMEDIATE`, {',
        '          constraintName: v[0].name,',
        '        });',
        '      }',
        '    }',
        '  }',
        '}',
        '',
        'export function alterConstraintInTx(tx, tableName, action) {',
        '  tx._ensureOpen();',
        '  const t = tx.tables.get(tableName);',
        '  if (!t) throw new PolicyError("UNKNOWN_TABLE", `Unknown table ${tableName}`);',
        '  if (action.op === "add") {',
        '    const spec = normalizeConstraintSpec(action.constraint);',
        '    if (t.constraints.some((c) => c.name === spec.name)) {',
        '      throw new PolicyError("DUPLICATE_CONSTRAINT", `Constraint ${spec.name} already exists`);',
        '    }',
        '    t.constraints.push(spec);',
        '    if (getEffectiveConstraintMode(tx, spec) === "IMMEDIATE") {',
        '      const v = evaluateTableViolations(tx.tables, tableName, tx, (c) => c.name === spec.name);',
        '      if (v.length > 0) {',
        '        t.constraints.pop();',
        '        throw new PolicyError("CONSTRAINT_VIOLATION", `Added constraint ${spec.name} violated`, {',
        '          constraintName: spec.name,',
        '        });',
        '      }',
        '    }',
        '    return;',
        '  }',
        '  if (action.op === "drop") {',
        '    const idx = t.constraints.findIndex((c) => c.name === action.constraintName);',
        '    if (idx === -1) {',
        '      throw new PolicyError("UNKNOWN_CONSTRAINT", `Unknown constraint ${action.constraintName}`);',
        '    }',
        '    t.constraints.splice(idx, 1);',
        '    tx.modeOverrides.delete(action.constraintName);',
        '    return;',
        '  }',
        '  throw new PolicyError("INVALID_DDL_OP", `Unknown op ${action.op}`);',
        '}',
      ].join('\n') + '\n',
      'src/cli/inspect.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        "import { evaluateTableViolations, getEffectiveConstraintMode } from '../core/shared.mjs';",
        '',
        'export function inspectTableConstraints(engineOrTx, tableName) {',
        '  const isTx = Boolean(engineOrTx && engineOrTx.isTx);',
        '  const tablesMap = isTx ? engineOrTx.tables : engineOrTx.tables;',
        '  const t = tablesMap.get(tableName);',
        '  if (!t) throw new PolicyError("UNKNOWN_TABLE", `Unknown table ${tableName}`);',
        '  const txRef = isTx ? engineOrTx : null;',
        '  const violated = evaluateTableViolations(tablesMap, tableName, txRef);',
        '  return {',
        '    tableName,',
        '    constraints: t.constraints.map((c) => ({',
        '      name: c.name,',
        '      kind: c.kind,',
        '      columns: [...c.columns],',
        '      deferrable: c.deferrable,',
        '      initiallyDeferred: c.initiallyDeferred,',
        '      nullsDistinct: c.nullsDistinct,',
        '      effectiveMode: getEffectiveConstraintMode(txRef, c),',
        '    })),',
        '    pendingViolationCount: violated.length,',
        '  };',
        '}',
      ].join('\n') + '\n',
    },
    verifyHappySmoke(mod) {
      const eng = new mod.ConstraintEngine().createTable('items', {
        primaryKey: 'id',
        constraints: [{ name: 'uq_code', kind: 'UNIQUE', columns: ['code'] }],
      });
      const tx = mod.beginTx(eng);
      tx.insert('items', { id: 1, code: 'A' });
      tx.commit();
      assert.equal(eng.getRows('items').length, 1);
      eng.close();
    },
    oracleClauses: [
      {
        id: 'REQ-1',
        verify(mod) {
          const eng = new mod.ConstraintEngine().createTable('nodes', {
            primaryKey: 'id',
            constraints: [
              {
                name: 'fk_parent',
                kind: 'FOREIGN_KEY',
                columns: ['parentId'],
                refTable: 'nodes',
                refColumns: ['id'],
                deferrable: true,
                initiallyDeferred: true,
              },
              { name: 'uq_slug', kind: 'UNIQUE', columns: ['slug'], deferrable: false },
            ],
          });
          const tx = mod.beginTx(eng);
          assert.throws(() => mod.setConstraintsMode(tx, ['uq_slug'], 'DEFERRED'), (e) => e.code === 'NOT_DEFERRABLE');
          // Insert child referencing not-yet-inserted parent under deferred FK!
          tx.insert('nodes', { id: 2, parentId: 1, slug: 'child' });
          assert.throws(
            () => mod.setConstraintsMode(tx, ['fk_parent'], 'IMMEDIATE'),
            (e) => e.code === 'CONSTRAINT_VIOLATION' && e.details?.constraintName === 'fk_parent',
          );
          tx.insert('nodes', { id: 1, parentId: null, slug: 'root' });
          mod.setConstraintsMode(tx, ['fk_parent'], 'IMMEDIATE');
          tx.commit();
          assert.equal(eng.getRows('nodes').length, 2);
          eng.close();
        },
      },
      {
        id: 'REQ-2',
        verify(mod) {
          const eng = new mod.ConstraintEngine().createTable('accounts', {
            primaryKey: 'id',
            constraints: [
              { name: 'uq_alias', kind: 'UNIQUE', columns: ['alias'], deferrable: true, initiallyDeferred: true },
            ],
          });
          const tx1 = mod.beginTx(eng);
          tx1.insert('accounts', { id: 1, alias: 'primary' });
          tx1.commit();

          const tx2 = mod.beginTx(eng);
          tx2.insert('accounts', { id: 2, alias: 'primary' });
          mod.alterConstraintInTx(tx2, 'accounts', {
            op: 'add',
            constraint: { name: 'uq_extra', kind: 'UNIQUE', columns: ['extra'], deferrable: true, initiallyDeferred: true },
          });
          assert.throws(
            () => tx2.commit(),
            (e) => e.code === 'CONSTRAINT_VIOLATION' && e.details?.constraintName === 'uq_alias',
          );
          // Rows AND mid-tx DDL rolled back, and arena slots remain 100% consistent on close()!
          assert.equal(eng.getRows('accounts').length, 1);
          assert.equal(mod.inspectTableConstraints(eng, 'accounts').constraints.length, 1);
          eng.close();
        },
      },
      {
        id: 'REQ-3',
        verify(mod) {
          const eng = new mod.ConstraintEngine().createTable('tokens', {
            primaryKey: 'id',
            constraints: [
              {
                name: 'uq_tenant_scope',
                kind: 'UNIQUE',
                columns: ['tenant', 'scope'],
                nullsDistinct: false,
                deferrable: true,
                initiallyDeferred: true,
              },
            ],
          });
          const tx = mod.beginTx(eng);
          tx.insert('tokens', { id: 1, tenant: 't1', scope: null });
          tx.insert('tokens', { id: 2, tenant: 't1', scope: null });
          assert.equal(mod.inspectTableConstraints(tx, 'tokens').pendingViolationCount, 1);
          assert.throws(() => tx.commit(), (e) => e.code === 'CONSTRAINT_VIOLATION');
          eng.close();
        },
      },
      {
        id: 'REQ-4',
        verify(mod) {
          const eng = new mod.ConstraintEngine().createTable('ledger', {
            primaryKey: 'id',
            constraints: [
              { name: 'uq_ref', kind: 'UNIQUE', columns: ['ref'], deferrable: true, initiallyDeferred: true },
            ],
          });
          const tx = mod.beginTx(eng);
          tx.insert('ledger', { id: 1, ref: 'dup' });
          tx.insert('ledger', { id: 2, ref: 'dup' });
          // Dropping uq_ref inside tx clears the pending deferred violation if committed,
          // OR if rolled back, restores uq_ref intact!
          mod.alterConstraintInTx(tx, 'ledger', { op: 'drop', constraintName: 'uq_ref' });
          tx.rollback();
          assert.equal(mod.inspectTableConstraints(eng, 'ledger').constraints.length, 1);

          const tx2 = mod.beginTx(eng);
          tx2.insert('ledger', { id: 1, ref: 'dup' });
          tx2.insert('ledger', { id: 2, ref: 'dup' });
          mod.alterConstraintInTx(tx2, 'ledger', { op: 'drop', constraintName: 'uq_ref' });
          tx2.commit();
          assert.equal(eng.getRows('ledger').length, 2);
          assert.equal(mod.inspectTableConstraints(eng, 'ledger').constraints.length, 0);
          eng.close();
        },
      },
      {
        id: 'REQ-5',
        verify(mod) {
          const eng = new mod.ConstraintEngine().createTable('orders', {
            primaryKey: 'id',
            constraints: [
              { name: 'uq_ext', kind: 'UNIQUE', columns: ['ext'], deferrable: true, initiallyDeferred: false },
            ],
          });
          const tx = mod.beginTx(eng);
          mod.setConstraintsMode(tx, ['uq_ext'], 'DEFERRED');
          tx.insert('orders', { id: 1, ext: 'X' });
          tx.insert('orders', { id: 2, ext: 'X' });
          const txSnap = mod.inspectTableConstraints(tx, 'orders');
          assert.equal(txSnap.constraints[0].effectiveMode, 'DEFERRED');
          assert.equal(txSnap.pendingViolationCount, 1);
          const engSnap = mod.inspectTableConstraints(eng, 'orders');
          assert.equal(engSnap.constraints[0].effectiveMode, 'IMMEDIATE');
          assert.equal(engSnap.pendingViolationCount, 0);
          tx.rollback();
          eng.close();
        },
      },
    ],
    buildMutants(refFiles) {
      return [
        // Mutant 1: Arena leak when alterConstraintInTx allocates an engine descriptor that is never freed on rollback/failed commit
        {
          ...refFiles,
          'src/core/secondary.mjs': refFiles['src/core/secondary.mjs'].replace(
            't.constraints.push(spec);',
            'tx.engine._allocDescriptor(spec);\n    t.constraints.push(spec);',
          ),
        },
        // Mutant 2: nullsDistinct:false ignored (always skips null tuples)
        {
          ...refFiles,
          'src/core/shared.mjs': refFiles['src/core/shared.mjs'].replace(
            'if (c.nullsDistinct && vals.some((v) => v === null)) continue;',
            'if (vals.some((v) => v === null)) continue;',
          ),
        },
        // Mutant 3: Sibling CLI inspectTableConstraints always inspects committed engine.tables instead of open tx
        {
          ...refFiles,
          'src/cli/inspect.mjs': refFiles['src/cli/inspect.mjs'].replace(
            'const tablesMap = isTx ? engineOrTx.tables : engineOrTx.tables;',
            'const tablesMap = isTx ? engineOrTx.engine.tables : engineOrTx.tables;',
          ),
        },
      ];
    },
  }),

  // 10. Caddy-inspired: Idempotent stream slots across duplicate/concurrent aborts,
  // parent->child forkSubrequest deadline clamping & abort cascade, openResponseGuard byte/chunk overflow
  // cascading to child subrequests, 150-stream churn check, and non-mutating inspectStreamBudgets.
  buildPrsiBrownfieldTask({
    id: 'prsi-10-stream-subrequest-budget-cascades',
    title: 'Idempotent Stream Slot Release, Subrequest Abort Cascades & Response Byte/Chunk Guards',
    requiredExports: [
      'StreamMultiplexer',
      'openRequestStream',
      'forkSubrequest',
      'openResponseGuard',
      'inspectStreamBudgets',
    ],
    typesDts: [
      'export declare class StreamMultiplexer { constructor(routes: Record<string, { maxConcurrentStreams: number; maxResponseBytes?: number; maxChunks?: number }>); sweepExpired(nowMs: number): string[]; }',
      'export declare function openRequestStream(mux: StreamMultiplexer, opts: { routeKey: string; nowMs: number; timeoutMs?: number; onFinish?: Function }): object;',
      'export declare function forkSubrequest(mux: StreamMultiplexer, parentStream: object, opts: { routeKey?: string; nowMs: number; timeoutMs?: number; onFinish?: Function }): object;',
      'export declare function openResponseGuard(mux: StreamMultiplexer, stream: object, opts?: { maxResponseBytes?: number; maxChunks?: number }): object;',
      'export declare function inspectStreamBudgets(mux: StreamMultiplexer, nowMs: number): object;',
    ].join('\n'),
    specMarkdown: `# Idempotent Stream Slot Release, Subrequest Abort Cascades & Response Byte/Chunk Guards

## Overview
\`StreamMultiplexer\` enforces per-route stream concurrency and response payload budgets across three modules:
1. \`openRequestStream\` and \`forkSubrequest\` in \`src/core/primary.mjs\`
2. \`openResponseGuard\` in \`src/core/secondary.mjs\`
3. \`inspectStreamBudgets\` in \`src/cli/inspect.mjs\`

Currently, all three modules manipulate raw route counters via \`adjustSlotCounterRaw\` in \`src/core/shared.mjs\`: calling \`stream.abort()\` and \`responseGuard.close()\` (or parent abort + child abort) double-decrements \`activeStreams\` into negative values, \`forkSubrequest\` neither clamps deadlines to \`parentStream\` nor cascades parent aborts, \`openResponseGuard\` overflows fail to cascade to active child subrequests, and \`inspectStreamBudgets\` mutates stream state.

## Requirements

### REQ-1: Idempotent Stream Lifecycle & Duplicate-Abort Slot Preservation
- \`new StreamMultiplexer(routes)\` registers per-route \`{ maxConcurrentStreams, maxResponseBytes?, maxChunks? }\` (\`maxConcurrentStreams\` positive integer, else \`PolicyError("INVALID_BUDGET")\`). Unknown \`routeKey\` throws \`PolicyError("UNKNOWN_ROUTE")\`.
- \`openRequestStream(mux, { routeKey, nowMs, timeoutMs?, onFinish? })\` acquires 1 slot on \`routeKey\` (throwing \`PolicyError("STREAM_BUDGET_EXHAUSTED")\` when \`activeStreams >= maxConcurrentStreams\`), sets \`deadlineAtMs = timeoutMs !== undefined ? nowMs + timeoutMs : null\`, and returns a stream handle with \`.streamId\`, \`.routeKey\`, \`.deadlineAtMs\`, \`.isSubrequest === false\`, \`.status\` (\`"open" | "completed" | "aborted"\`), \`.abortReason\`, \`.complete()\`, and \`.abort(reason = "aborted")\`.
- **Strict Idempotency**: Calling \`.complete()\`, \`.abort()\`, \`mux.sweepExpired(nowMs)\`, or \`responseGuard.close()\` in any combination or repeated calls transitions the stream to terminal state **at most once**, releases its route slot **exactly once** (never under-counting other open streams on \`routeKey\`!), and invokes \`onFinish({ streamId, status, reason })\` at most once.

### REQ-2: Parent -> Child Subrequest Deadline Clamping & One-Way Abort Cascade (\`forkSubrequest\`)
- \`forkSubrequest(mux, parentStream, { routeKey = parentStream.routeKey, nowMs, timeoutMs?, onFinish? })\`:
  - If \`parentStream.status !== "open"\` or (\`parentStream.deadlineAtMs !== null && nowMs >= parentStream.deadlineAtMs\`), throws \`PolicyError("PARENT_CLOSED")\` without consuming a slot.
  - Acquires 1 slot on target \`routeKey\` (\`STREAM_BUDGET_EXHAUSTED\` if full), marks \`.isSubrequest = true\`, and clamps \`deadlineAtMs\` to \`min(parentStream.deadlineAtMs, nowMs + timeoutMs)\` across whichever deadlines are non-null (Note: \`nowMs >= deadlineAtMs\` means expired!).
  - **One-Way Cascade**: When \`parentStream\` aborts (including via timeout sweep or response budget overflow!), all still-open child and grandchild subrequests immediately abort with \`reason = "parent_aborted"\` and release their slots once. Completing or aborting a child subrequest NEVER aborts \`parentStream\` and detaches the finished child from \`parentStream\`'s active child set so long-lived parents do not leak finished child references!

### REQ-3: Response Byte & Chunk Budget Guard (\`openResponseGuard\` in \`src/core/secondary.mjs\`)
- \`openResponseGuard(mux, stream, { maxResponseBytes?, maxChunks? } = {})\` inherits route \`maxResponseBytes\` and \`maxChunks\` field-by-field when omitted in \`opts\`:
  - \`guard.writeChunk(byteLength, nowMs = 0)\`: if \`stream.status !== "open"\`, throws \`PolicyError("STREAM_ABORTED")\`. If \`stream.deadlineAtMs !== null && nowMs >= stream.deadlineAtMs\`, aborts \`stream\` with \`"deadline_exceeded"\` (cascading to children!) and throws \`PolicyError("STREAM_EXPIRED")\`.
  - Accumulates \`bytesWritten += byteLength\` and \`chunksWritten += 1\`. If \`maxResponseBytes !== undefined && bytesWritten > maxResponseBytes\` or \`maxChunks !== undefined && chunksWritten > maxChunks\`, immediately aborts \`stream\` with \`"response_budget_exceeded"\` (releasing \`stream\`'s slot once and cascading \`"parent_aborted"\` to any open subrequests of \`stream\`!) and throws \`PolicyError("RESPONSE_BUDGET_EXCEEDED")\`.
  - \`guard.close()\` idempotently completes \`stream\` if still open (releasing its slot once; never double-releasing if \`stream\` already aborted or completed!).

### REQ-4: Timeout Sweep & Zero Leak Across 150+ Churn Operations
- \`mux.sweepExpired(nowMs)\` aborts every open stream with \`deadlineAtMs !== null && nowMs >= deadlineAtMs\` with \`reason = "deadline_exceeded"\` (including cascading to children) and returns sorted aborted \`streamId[]\`.
- Across 150+ interleaved streams, nested subrequests, response budget overflows, timeout sweeps, and duplicate \`.abort()\` / \`guard.close()\` calls, once all streams finish, every route has \`activeStreams === 0\` and \`availableSlots === maxConcurrentStreams\`.

### REQ-5: Non-Mutating Sibling CLI Stream Budget Auditor (\`inspectStreamBudgets\` in \`src/cli/inspect.mjs\`)
- \`inspectStreamBudgets(mux, nowMs)\` MUST NOT abort, sweep, or mutate any stream!
- Returns \`{ totalActive: number, routes: Array<{ routeKey, maxConcurrentStreams, activeStreams, activeSubrequests, expiringAtOrBeforeNow, availableSlots }> }\` (in route registration order), counting currently open streams on each \`routeKey\`, how many of those open streams on \`routeKey\` have \`isSubrequest === true\`, and how many currently open streams on \`routeKey\` have \`deadlineAtMs !== null && nowMs >= deadlineAtMs\`.

## Verification
- Run \`node --test\` and \`npm run typecheck\`.
`,
    headCoreShared: [
      "import { PolicyError } from '../support/errors.mjs';",
      '',
      'export class StreamMultiplexer {',
      '  constructor(routes = {}) {',
      '    this.nextId = 1;',
      '    this.routes = new Map();',
      '    this.streams = new Map();',
      '    for (const [k, cfg] of Object.entries(routes)) {',
      '      this.routes.set(k, { ...cfg, activeStreams: 0 });',
      '    }',
      '  }',
      '  sweepExpired(nowMs) {',
      '    const out = [];',
      '    for (const s of this.streams.values()) {',
      '      if (s.status === "open" && s.deadlineAtMs !== null && nowMs >= s.deadlineAtMs) {',
      '        s.abort("deadline_exceeded");',
      '        out.push(s.streamId);',
      '      }',
      '    }',
      '    return out.sort();',
      '  }',
      '}',
      '',
      '// Legacy helper shared by primary, secondary, and cli/inspect:',
      '// BUG: raw counter adjustment without per-stream idempotency!',
      'export function adjustSlotCounterRaw(mux, routeKey, delta) {',
      '  const r = mux.routes.get(routeKey);',
      '  if (!r) throw new PolicyError("UNKNOWN_ROUTE", `Unknown route ${routeKey}`);',
      '  r.activeStreams += delta;',
      '  return r;',
      '}',
    ].join('\n') + '\n',
    headCorePrimary: [
      "import { PolicyError } from '../support/errors.mjs';",
      "import { adjustSlotCounterRaw } from './shared.mjs';",
      '',
      'export function openRequestStream(mux, { routeKey, nowMs, timeoutMs, onFinish }) {',
      '  const r = mux.routes.get(routeKey);',
      '  if (!r) throw new PolicyError("UNKNOWN_ROUTE", `Unknown route ${routeKey}`);',
      '  if (r.activeStreams >= r.maxConcurrentStreams) {',
      '    throw new PolicyError("STREAM_BUDGET_EXHAUSTED", "Route full");',
      '  }',
      '  adjustSlotCounterRaw(mux, routeKey, 1);',
      '  const streamId = `s-${mux.nextId++}`;',
      '  const stream = {',
      '    streamId,',
      '    routeKey,',
      '    isSubrequest: false,',
      '    status: "open",',
      '    abortReason: null,',
      '    deadlineAtMs: timeoutMs !== undefined ? nowMs + timeoutMs : null,',
      '    complete() {',
      '      this.status = "completed";',
      '      adjustSlotCounterRaw(mux, routeKey, -1);',
      '      if (onFinish) onFinish({ streamId, status: "completed", reason: null });',
      '    },',
      '    abort(reason = "aborted") {',
      '      this.status = "aborted";',
      '      this.abortReason = reason;',
      '      adjustSlotCounterRaw(mux, routeKey, -1);',
      '      if (onFinish) onFinish({ streamId, status: "aborted", reason });',
      '    },',
      '  };',
      '  mux.streams.set(streamId, stream);',
      '  return stream;',
      '}',
      '',
      'export function forkSubrequest(mux, parentStream, opts = {}) {',
      '  return openRequestStream(mux, { ...opts, routeKey: opts.routeKey ?? parentStream.routeKey });',
      '}',
    ].join('\n') + '\n',
    headCoreSecondary: [
      "import { PolicyError } from '../support/errors.mjs';",
      "import { adjustSlotCounterRaw } from './shared.mjs';",
      '',
      'export function openResponseGuard(mux, stream, opts = {}) {',
      '  const r = mux.routes.get(stream.routeKey);',
      '  const maxBytes = opts.maxResponseBytes ?? r.maxResponseBytes;',
      '  let bytesWritten = 0;',
      '  return {',
      '    writeChunk(byteLength) {',
      '      bytesWritten += byteLength;',
      '      if (maxBytes !== undefined && bytesWritten > maxBytes) {',
      '        stream.abort("response_budget_exceeded");',
      '        throw new PolicyError("RESPONSE_BUDGET_EXCEEDED", "Response too large");',
      '      }',
      '    },',
      '    close() {',
      '      adjustSlotCounterRaw(mux, stream.routeKey, -1);',
      '      stream.status = "completed";',
      '    },',
      '  };',
      '}',
    ].join('\n') + '\n',
    headCliInspect: [
      "import { adjustSlotCounterRaw } from '../core/shared.mjs';",
      '',
      'export function inspectStreamBudgets(mux, nowMs = 0) {',
      '  mux.sweepExpired(nowMs);',
      '  const routes = [];',
      '  let totalActive = 0;',
      '  for (const [routeKey, cfg] of mux.routes.entries()) {',
      '    const r = adjustSlotCounterRaw(mux, routeKey, 0);',
      '    totalActive += r.activeStreams;',
      '    routes.push({',
      '      routeKey,',
      '      maxConcurrentStreams: r.maxConcurrentStreams,',
      '      activeStreams: r.activeStreams,',
      '      activeSubrequests: 0,',
      '      expiringAtOrBeforeNow: 0,',
      '      availableSlots: r.maxConcurrentStreams - r.activeStreams,',
      '    });',
      '  }',
      '  return { totalActive, routes };',
      '}',
    ].join('\n') + '\n',
    headIndex: [
      "export { PolicyError } from './support/errors.mjs';",
      "export { StreamMultiplexer } from './core/shared.mjs';",
      "export { openRequestStream, forkSubrequest } from './core/primary.mjs';",
      "export { openResponseGuard } from './core/secondary.mjs';",
      "export { inspectStreamBudgets } from './cli/inspect.mjs';",
    ].join('\n') + '\n',
    baselineTest: [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { StreamMultiplexer, openRequestStream } from '../src/index.mjs';",
      '',
      "test('enforces route maxConcurrentStreams and frees slot on complete()', () => {",
      '  const mux = new StreamMultiplexer({ "/api": { maxConcurrentStreams: 1 } });',
      '  const s1 = openRequestStream(mux, { routeKey: "/api", nowMs: 100 });',
      '  assert.throws(() => openRequestStream(mux, { routeKey: "/api", nowMs: 101 }), (e) => e.code === "STREAM_BUDGET_EXHAUSTED");',
      '  s1.complete();',
      '  const s2 = openRequestStream(mux, { routeKey: "/api", nowMs: 102 });',
      '  s2.complete();',
      '});',
    ].join('\n') + '\n',
    issueRegressionTest: [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { StreamMultiplexer, openRequestStream } from '../../src/index.mjs';",
      '',
      "test('upstream issue: onFinish callback receives streamId, status, and reason', () => {",
      '  const events = [];',
      '  const mux = new StreamMultiplexer({ "/v1": { maxConcurrentStreams: 2 } });',
      '  const s = openRequestStream(mux, { routeKey: "/v1", nowMs: 0, onFinish: (ev) => events.push(ev) });',
      '  s.abort("client_reset");',
      '  assert.deepEqual(events, [{ streamId: s.streamId, status: "aborted", reason: "client_reset" }]);',
      '});',
    ].join('\n') + '\n',
    referencePatch: {
      'src/core/shared.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        '',
        'export class StreamMultiplexer {',
        '  constructor(routes = {}) {',
        '    this.nextId = 1;',
        '    this.routes = new Map();',
        '    this.openStreams = new Map();',
        '    for (const [k, cfg] of Object.entries(routes)) {',
        '      if (!cfg || !Number.isInteger(cfg.maxConcurrentStreams) || cfg.maxConcurrentStreams <= 0) {',
        '        throw new PolicyError("INVALID_BUDGET", `Invalid maxConcurrentStreams for ${k}`);',
        '      }',
        '      this.routes.set(k, {',
        '        routeKey: k,',
        '        maxConcurrentStreams: cfg.maxConcurrentStreams,',
        '        maxResponseBytes: cfg.maxResponseBytes,',
        '        maxChunks: cfg.maxChunks,',
        '        activeStreams: 0,',
        '      });',
        '    }',
        '  }',
        '  sweepExpired(nowMs) {',
        '    const snapshot = [...this.openStreams.values()];',
        '    const aborted = [];',
        '    for (const s of snapshot) {',
        '      if (s.status === "open" && s.deadlineAtMs !== null && nowMs >= s.deadlineAtMs) {',
        '        s._terminate("aborted", "deadline_exceeded", aborted);',
        '      }',
        '    }',
        '    return [...new Set(aborted)].sort();',
        '  }',
        '}',
        '',
        'export function getRouteOrThrow(mux, routeKey) {',
        '  const r = mux.routes.get(routeKey);',
        '  if (!r) throw new PolicyError("UNKNOWN_ROUTE", `Unknown route ${routeKey}`);',
        '  return r;',
        '}',
        '',
        'export function createManagedStream(mux, { routeKey, isSubrequest, deadlineAtMs, parentStream = null, onFinish = null }) {',
        '  const route = getRouteOrThrow(mux, routeKey);',
        '  if (route.activeStreams >= route.maxConcurrentStreams) {',
        '    throw new PolicyError("STREAM_BUDGET_EXHAUSTED", `Route ${routeKey} concurrency exhausted`);',
        '  }',
        '  route.activeStreams += 1;',
        '  const streamId = `s-${mux.nextId++}`;',
        '  const stream = {',
        '    streamId,',
        '    routeKey,',
        '    isSubrequest,',
        '    deadlineAtMs,',
        '    status: "open",',
        '    abortReason: null,',
        '    parent: parentStream,',
        '    children: new Set(),',
        '    _terminate(nextStatus, reason, abortedCollector = null) {',
        '      if (this.status !== "open") return false;',
        '      this.status = nextStatus;',
        '      this.abortReason = nextStatus === "aborted" ? reason : null;',
        '      route.activeStreams -= 1;',
        '      mux.openStreams.delete(this.streamId);',
        '      if (this.parent) {',
        '        this.parent.children.delete(this);',
        '        this.parent = null;',
        '      }',
        '      if (nextStatus === "aborted" && abortedCollector) {',
        '        abortedCollector.push(this.streamId);',
        '      }',
        '      if (onFinish) {',
        '        onFinish({ streamId: this.streamId, status: nextStatus, reason: this.abortReason });',
        '      }',
        '      if (nextStatus === "aborted") {',
        '        const kids = [...this.children];',
        '        this.children.clear();',
        '        for (const child of kids) {',
        '          child._terminate("aborted", "parent_aborted", abortedCollector);',
        '        }',
        '      } else {',
        '        // Detach parent pointer from any remaining independent children on normal completion',
        '        for (const child of this.children) {',
        '          child.parent = null;',
        '        }',
        '        this.children.clear();',
        '      }',
        '      return true;',
        '    },',
        '    complete() {',
        '      return this._terminate("completed", null);',
        '    },',
        '    abort(reason = "aborted") {',
        '      return this._terminate("aborted", reason);',
        '    },',
        '  };',
        '  if (parentStream) {',
        '    parentStream.children.add(stream);',
        '  }',
        '  mux.openStreams.set(streamId, stream);',
        '  return stream;',
        '}',
      ].join('\n') + '\n',
      'src/core/primary.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        "import { createManagedStream } from './shared.mjs';",
        '',
        'export function openRequestStream(mux, { routeKey, nowMs, timeoutMs, onFinish }) {',
        '  const deadlineAtMs = timeoutMs !== undefined ? nowMs + timeoutMs : null;',
        '  return createManagedStream(mux, {',
        '    routeKey,',
        '    isSubrequest: false,',
        '    deadlineAtMs,',
        '    parentStream: null,',
        '    onFinish,',
        '  });',
        '}',
        '',
        'export function forkSubrequest(mux, parentStream, { routeKey, nowMs, timeoutMs, onFinish } = {}) {',
        '  if (!parentStream || parentStream.status !== "open") {',
        '    throw new PolicyError("PARENT_CLOSED", "Parent stream is already closed");',
        '  }',
        '  if (parentStream.deadlineAtMs !== null && nowMs >= parentStream.deadlineAtMs) {',
        '    throw new PolicyError("PARENT_CLOSED", "Parent stream deadline has already expired");',
        '  }',
        '  const ownDeadline = timeoutMs !== undefined ? nowMs + timeoutMs : null;',
        '  let effectiveDeadline = parentStream.deadlineAtMs;',
        '  if (ownDeadline !== null) {',
        '    effectiveDeadline = effectiveDeadline === null ? ownDeadline : Math.min(effectiveDeadline, ownDeadline);',
        '  }',
        '  return createManagedStream(mux, {',
        '    routeKey: routeKey ?? parentStream.routeKey,',
        '    isSubrequest: true,',
        '    deadlineAtMs: effectiveDeadline,',
        '    parentStream,',
        '    onFinish,',
        '  });',
        '}',
      ].join('\n') + '\n',
      'src/core/secondary.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        "import { getRouteOrThrow } from './shared.mjs';",
        '',
        'export function openResponseGuard(mux, stream, opts = {}) {',
        '  const route = getRouteOrThrow(mux, stream.routeKey);',
        '  const maxResponseBytes = opts.maxResponseBytes !== undefined ? opts.maxResponseBytes : route.maxResponseBytes;',
        '  const maxChunks = opts.maxChunks !== undefined ? opts.maxChunks : route.maxChunks;',
        '  let bytesWritten = 0;',
        '  let chunksWritten = 0;',
        '',
        '  return {',
        '    writeChunk(byteLength, nowMs = 0) {',
        '      if (stream.status !== "open") {',
        '        throw new PolicyError("STREAM_ABORTED", "Cannot write chunk to closed stream");',
        '      }',
        '      if (stream.deadlineAtMs !== null && nowMs >= stream.deadlineAtMs) {',
        '        stream.abort("deadline_exceeded");',
        '        throw new PolicyError("STREAM_EXPIRED", "Stream deadline exceeded");',
        '      }',
        '      if (!Number.isFinite(byteLength) || byteLength < 0) {',
        '        throw new PolicyError("INVALID_CHUNK", "byteLength must be non-negative");',
        '      }',
        '      bytesWritten += byteLength;',
        '      chunksWritten += 1;',
        '      if (',
        '        (maxResponseBytes !== undefined && bytesWritten > maxResponseBytes) ||',
        '        (maxChunks !== undefined && chunksWritten > maxChunks)',
        '      ) {',
        '        stream.abort("response_budget_exceeded");',
        '        throw new PolicyError("RESPONSE_BUDGET_EXCEEDED", "Response budget exceeded");',
        '      }',
        '      return { bytesWritten, chunksWritten };',
        '    },',
        '    close() {',
        '      if (stream.status === "open") {',
        '        stream.complete();',
        '      }',
        '    },',
        '  };',
        '}',
      ].join('\n') + '\n',
      'src/cli/inspect.mjs': [
        'export function inspectStreamBudgets(mux, nowMs = 0) {',
        '  const routes = [];',
        '  let totalActive = 0;',
        '  for (const [routeKey, cfg] of mux.routes.entries()) {',
        '    let activeSubrequests = 0;',
        '    let expiringAtOrBeforeNow = 0;',
        '    for (const s of mux.openStreams.values()) {',
        '      if (s.routeKey !== routeKey || s.status !== "open") continue;',
        '      if (s.isSubrequest) activeSubrequests += 1;',
        '      if (s.deadlineAtMs !== null && nowMs >= s.deadlineAtMs) expiringAtOrBeforeNow += 1;',
        '    }',
        '    totalActive += cfg.activeStreams;',
        '    routes.push({',
        '      routeKey,',
        '      maxConcurrentStreams: cfg.maxConcurrentStreams,',
        '      activeStreams: cfg.activeStreams,',
        '      activeSubrequests,',
        '      expiringAtOrBeforeNow,',
        '      availableSlots: cfg.maxConcurrentStreams - cfg.activeStreams,',
        '    });',
        '  }',
        '  return { totalActive, routes };',
        '}',
      ].join('\n') + '\n',
    },
    verifyHappySmoke(mod) {
      const mux = new mod.StreamMultiplexer({ '/ok': { maxConcurrentStreams: 2 } });
      const s = mod.openRequestStream(mux, { routeKey: '/ok', nowMs: 0 });
      s.complete();
      assert.equal(mod.inspectStreamBudgets(mux, 0).totalActive, 0);
    },
    oracleClauses: [
      {
        id: 'REQ-1',
        verify(mod) {
          let finishCalls = 0;
          const mux = new mod.StreamMultiplexer({ '/r': { maxConcurrentStreams: 2 } });
          const s1 = mod.openRequestStream(mux, { routeKey: '/r', nowMs: 0, onFinish: () => { finishCalls += 1; } });
          const s2 = mod.openRequestStream(mux, { routeKey: '/r', nowMs: 0 });
          const g1 = mod.openResponseGuard(mux, s1, { maxResponseBytes: 100 });
          s1.abort('first');
          s1.abort('second');
          g1.close();
          s1.complete();
          assert.equal(finishCalls, 1);
          // s2 is STILL open -> only 1 slot must be free, NOT 2!
          const s3 = mod.openRequestStream(mux, { routeKey: '/r', nowMs: 1 });
          assert.throws(() => mod.openRequestStream(mux, { routeKey: '/r', nowMs: 2 }), (e) => e.code === 'STREAM_BUDGET_EXHAUSTED');
          s2.complete();
          s3.complete();
        },
      },
      {
        id: 'REQ-2',
        verify(mod) {
          const mux = new mod.StreamMultiplexer({
            '/edge': { maxConcurrentStreams: 2 },
            '/upstream': { maxConcurrentStreams: 2 },
          });
          const parent = mod.openRequestStream(mux, { routeKey: '/edge', nowMs: 100, timeoutMs: 50 });
          const child = mod.forkSubrequest(mux, parent, { routeKey: '/upstream', nowMs: 110, timeoutMs: 200 });
          const grand = mod.forkSubrequest(mux, child, { routeKey: '/upstream', nowMs: 115, timeoutMs: 10 });
          assert.equal(child.deadlineAtMs, 150);
          assert.equal(grand.deadlineAtMs, 125);
          // Aborting child does NOT abort parent
          grand.complete();
          assert.equal(parent.status, 'open');
          // Aborting parent cascades to child!
          parent.abort('client_disconnect');
          assert.equal(child.status, 'aborted');
          assert.equal(child.abortReason, 'parent_aborted');
          assert.throws(() => mod.forkSubrequest(mux, parent, { nowMs: 120 }), (e) => e.code === 'PARENT_CLOSED');
        },
      },
      {
        id: 'REQ-3',
        verify(mod) {
          const mux = new mod.StreamMultiplexer({
            '/dl': { maxConcurrentStreams: 2, maxResponseBytes: 50, maxChunks: 3 },
            '/auth': { maxConcurrentStreams: 1 },
          });
          const parent = mod.openRequestStream(mux, { routeKey: '/dl', nowMs: 0, timeoutMs: 500 });
          const sub = mod.forkSubrequest(mux, parent, { routeKey: '/auth', nowMs: 10 });
          const guard = mod.openResponseGuard(mux, parent, { maxChunks: 2 }); // inherits maxResponseBytes: 50!
          guard.writeChunk(20, 15);
          assert.throws(
            () => guard.writeChunk(35, 20),
            (e) => e.code === 'RESPONSE_BUDGET_EXCEEDED',
          );
          assert.equal(parent.status, 'aborted');
          assert.equal(sub.status, 'aborted');
          assert.equal(sub.abortReason, 'parent_aborted');
          assert.equal(mod.inspectStreamBudgets(mux, 25).totalActive, 0);
        },
      },
      {
        id: 'REQ-4',
        verify(mod) {
          const mux = new mod.StreamMultiplexer({ '/work': { maxConcurrentStreams: 4, maxResponseBytes: 30 } });
          const longParent = mod.openRequestStream(mux, { routeKey: '/work', nowMs: 0, timeoutMs: 10_000 });
          for (let i = 0; i < 155; i += 1) {
            const sub = mod.forkSubrequest(mux, longParent, { nowMs: i, timeoutMs: 10 });
            const g = mod.openResponseGuard(mux, sub);
            if (i % 3 === 0) {
              assert.throws(() => g.writeChunk(40, i + 1), (e) => e.code === 'RESPONSE_BUDGET_EXCEEDED');
              g.close();
            } else if (i % 3 === 1) {
              mux.sweepExpired(i + 20);
              sub.abort('dup');
            } else {
              g.writeChunk(10, i + 1);
              g.close();
              sub.complete();
            }
          }
          assert.equal(longParent.children?.size ?? 0, 0);
          longParent.complete();
          const audit = mod.inspectStreamBudgets(mux, 500);
          assert.equal(audit.totalActive, 0);
          assert.equal(audit.routes[0].availableSlots, 4);
        },
      },
      {
        id: 'REQ-5',
        verify(mod) {
          const mux = new mod.StreamMultiplexer({
            '/a': { maxConcurrentStreams: 3 },
            '/b': { maxConcurrentStreams: 2 },
          });
          const p = mod.openRequestStream(mux, { routeKey: '/a', nowMs: 100, timeoutMs: 50 });
          const c = mod.forkSubrequest(mux, p, { routeKey: '/b', nowMs: 110, timeoutMs: 10 });
          // At nowMs=130, c (deadline 120) is expiring, p (deadline 150) is not; inspectStreamBudgets MUST NOT sweep c!
          const snap = mod.inspectStreamBudgets(mux, 130);
          assert.equal(c.status, 'open');
          assert.equal(snap.totalActive, 2);
          assert.deepEqual(snap.routes, [
            { routeKey: '/a', maxConcurrentStreams: 3, activeStreams: 1, activeSubrequests: 0, expiringAtOrBeforeNow: 0, availableSlots: 2 },
            { routeKey: '/b', maxConcurrentStreams: 2, activeStreams: 1, activeSubrequests: 1, expiringAtOrBeforeNow: 1, availableSlots: 1 },
          ]);
          p.abort();
        },
      },
    ],
    buildMutants(refFiles) {
      return [
        // Mutant 1: ResponseGuard close() double-decrements activeStreams even after stream already aborted!
        {
          ...refFiles,
          'src/core/secondary.mjs': refFiles['src/core/secondary.mjs'].replace(
            'if (stream.status === "open") {\n        stream.complete();\n      }',
            'if (stream.status === "open") { stream.complete(); } else { route.activeStreams -= 1; }',
          ),
        },
        // Mutant 2: Parent abort fails to cascade to open child subrequests
        {
          ...refFiles,
          'src/core/shared.mjs': refFiles['src/core/shared.mjs'].replace(
            'for (const child of kids) {\n          child._terminate("aborted", "parent_aborted", abortedCollector);\n        }',
            '',
          ),
        },
        // Mutant 3: Sibling CLI inspectStreamBudgets destructively calls sweepExpired(nowMs)
        {
          ...refFiles,
          'src/cli/inspect.mjs': refFiles['src/cli/inspect.mjs'].replace(
            'const routes = [];',
            'mux.sweepExpired(nowMs);\n  const routes = [];',
          ),
        },
      ];
    },
  }),
];
