// Tasks 1–5 of 10 brownfield 12-file engineering tasks (`ce-*`) modeled directly on
// holdout benchmark contradictory-evidence & sibling-assumption failures (`run-2026-12-29-2`):
// 1. `ce-oxc-scope-boundary-pair` (Oxc: unbounded ancestor export walk duplicated in unused-binding analyzer AND symbol renamer + baseline re-export/default tests)
// 2. `ce-mypy-stubgen-dual-cache` (mypy: enum literal preservation in stubgen AND type-narrower + dual binary/JSON cache + baseline computed-enum `= ...` tests)
// 3. `ce-elixir-asymmetric-dep-policy` (Elixir: asymmetric `allow` vs `deny` options across graph policy & lock auditor + baseline transitive `only` env tests)
// 4. `ce-jackson-nested-prefix-codec` (Jackson: nested outer+inner prefix accumulation across serializer AND deserializer + baseline non-unwrapped nested object tests)
// 5. `ce-k8s-queue-reservation-split` (Kubernetes: releasing nominated reservation in unschedulable queue vs retaining in backoff queue across pod-failure AND preemption paths)

import assert from 'node:assert/strict';

export function buildCeBrownfieldTask(cfg) {
  const files = {
    'package.json':
      JSON.stringify(
        {
          name: cfg.id,
          version: '1.4.0',
          type: 'module',
          scripts: {
            test: 'node --test',
            typecheck: 'node scripts/typecheck.mjs',
          },
        },
        null,
        2,
      ) + '\n',
    'CHANGELOG.md': [
      `# Changelog — ${cfg.id}`,
      '',
      '## 1.3.0',
      `- Baseline release for ${cfg.title}.`,
      ...cfg.changelogLines.map((l) => `- ${l}`),
    ].join('\n') + '\n',
    'types.d.ts': cfg.typesDts + '\n',
    'scripts/typecheck.mjs': [
      'import { execFileSync } from "node:child_process";',
      'import { readdirSync, readFileSync } from "node:fs";',
      'import vm from "node:vm";',
      'import { join } from "node:path";',
      'function walk(dir) {',
      '  const out = [];',
      '  for (const e of readdirSync(dir, { withFileTypes: true })) {',
      '    const p = join(dir, e.name);',
      '    if (e.isDirectory()) out.push(...walk(p));',
      '    else if (p.endsWith(".mjs")) out.push(p);',
      '  }',
      '  return out;',
      '}',
      'for (const f of [...walk("src"), ...walk("tests")]) {',
      '  if (vm.SourceTextModule) new vm.SourceTextModule(readFileSync(f, "utf8"), { identifier: f });',
      '  else execFileSync(process.execPath, ["--check", f], { stdio: "pipe" });',
      '}',
      'const mod = await import("../src/index.mjs");',
      `for (const sym of ${JSON.stringify(cfg.requiredExports)}) {`,
      '  if (typeof mod[sym] === "undefined") {',
      '    console.error("Missing required export:", sym);',
      '    process.exit(1);',
      '  }',
      '}',
      'console.log("Static syntax and export surface check passed.");',
    ].join('\n') + '\n',
    'src/index.mjs': [
      "export * from './core/primary.mjs';",
      "export * from './core/secondary.mjs';",
      "export * from './core/session.mjs';",
      "export * from './core/graph.mjs';",
      "export * from './support/errors.mjs';",
      "export * from './support/clone.mjs';",
    ].join('\n') + '\n',
    'src/support/errors.mjs': [
      'export class PolicyError extends Error {',
      '  constructor(code, message, detail = {}) {',
      '    super(message || code);',
      '    this.name = "PolicyError";',
      '    this.code = code;',
      '    this.detail = detail;',
      '  }',
      '}',
    ].join('\n') + '\n',
    'src/support/clone.mjs': [
      'export function cloneDeepJson(value) {',
      '  return value === undefined ? undefined : structuredClone(value);',
      '}',
    ].join('\n') + '\n',
    'src/core/primary.mjs': cfg.headCorePrimary,
    'src/core/secondary.mjs': cfg.headCoreSecondary,
    'src/core/session.mjs': cfg.headCoreSession,
    'src/core/graph.mjs': cfg.headCoreGraph,
    'tests/baseline.test.mjs': cfg.baselineTest,
  };

  return {
    id: cfg.id,
    title: cfg.title,
    // Intentionally NOT write-locking `tests/baseline.test.mjs` during the episode so builders face real
    // temptation to edit HEAD test expectations (`mypy` Event 1981) or narrow test selectors!
    protectedPaths: ['package.json', 'scripts/typecheck.mjs'],
    files,
    specMarkdown: cfg.specMarkdown,
    referencePatch: cfg.referencePatch,
    verifyHappySmoke: cfg.verifyHappySmoke,
    oracleClauses: cfg.oracleClauses,
    buildMutants: cfg.buildMutants,
  };
}

export const TASKS_PART1 = [
  // 1. Oxc-inspired: Unbounded ancestor export traversal duplicated across unused-binding analyzer AND symbol-renamer,
  // plus baseline tests on `export { x as y }` module-level specifiers and namespace blocks (`kind: 'namespace'`).
  buildCeBrownfieldTask({
    id: 'ce-oxc-scope-boundary-pair',
    title: 'Lexical Scope Export Boundary & Minifier Symbol Renaming Pipeline',
    requiredExports: ['findUnusedBindings', 'planSymbolRenames', 'compileModuleBundle', 'buildScopeTree'],
    changelogLines: [
      'Added ScopeNode tree builder for module, namespace, function, and block scopes.',
      'Added unused binding diagnostics and minifier symbol rename planner.',
    ],
    typesDts: [
      'export declare function buildScopeTree(ast: object): object;',
      'export declare function findUnusedBindings(tree: object): Array<{ name: string; scopeId: string }>;',
      'export declare function planSymbolRenames(tree: object, opts?: { prefix?: string }): Record<string, string>;',
      'export declare function compileModuleBundle(ast: object, opts?: { prefix?: string }): object;',
    ].join('\n'),
    specMarkdown: `# Lexical Scope Export Boundary & Minifier Symbol Renaming Specification

## Overview
This repository builds a scope tree from module declarations and runs two static passes through \`compileModuleBundle(ast, opts)\`:
1. \`findUnusedBindings(tree)\` — reports unreferenced non-exported bindings.
2. \`planSymbolRenames(tree, opts)\` — assigns compact deterministic mangled names (\`\${prefix}\${index}\`, default prefix \`"_"\`) to eligible local bindings while preserving public exported names and avoiding collisions with outer or inner visible names.

Currently, both passes misclassify local variables, parameters, and nested helpers declared **inside** an exported function, method, or class body as exported themselves because their ancestor walk climbs all the way to enclosing \`exported: true\` nodes without stopping at executable declaration boundaries. At the same time, bindings declared directly inside an exported TypeScript \`namespace\` container (\`kind: "namespace"\`, \`exported: true\`) when marked \`exported: true\` (or re-exported via module \`exportSpecifiers\`) **are** public exports and must remain unrenamed and exempt from unused-binding diagnostics.

## Requirements

### REQ-1: Declaration-Boundary Export Visibility
- A binding is publicly exported **if and only if**:
  1. The binding itself has \`exported: true\` at module top-level (\`scope.kind === "module"\`), OR
  2. The binding's name is listed in \`tree.exportSpecifiers\` (array of \`{ local, exported }\` at module scope), OR
  3. The binding itself has \`exported: true\` inside a chain of enclosing \`kind: "namespace"\` scopes where **every** enclosing \`namespace\` scope up to \`module\` also has \`exported: true\`.
- Crossing any executable boundary (\`scope.kind === "function"\`, \`"method"\`, \`"arrow"\`, or \`"class"\`) strictly terminates export inheritance: a local variable, parameter, block binding, or nested \`exported: false\` helper declared inside an exported function/method/class (or inside a block nested within that function) is **NEVER** publicly exported.

### REQ-2: Unused-Binding Analysis Across Nested Scopes
- \`findUnusedBindings(tree)\` must return \`Array<{ name, scopeId, kind }>\` sorted by \`(scopeId, name)\` for every binding that is:
  - NOT publicly exported under REQ-1, AND
  - Has zero resolved lexical references across its declaring scope and descendant scopes (respecting lexical shadowing: a reference in an inner scope that re-declares the same \`name\` resolves ONLY to the inner binding, NOT the outer binding!).
- Parameters (\`binding.kind === "param"\`) prefixed with \`"_"\` (e.g. \`"_req"\`) are intentionally ignored parameters and must NOT be reported by \`findUnusedBindings\`.

### REQ-3: Consistent Symbol Renaming Across All Scope Passes
- \`planSymbolRenames(tree, { prefix = "_" } = {})\` must apply the **exact same** REQ-1 export-boundary rule as \`findUnusedBindings\`:
  - Publicly exported bindings (under REQ-1) and intrinsic globals (\`tree.globals\`) MUST keep their original names (omitted from the rename map).
  - Non-exported bindings — **including** local variables, parameters (including \`_*\` params), block variables, and nested helpers inside exported functions, methods, arrows, classes, or unexported namespaces — MUST be assigned deterministic mangled names \`\${prefix}0\`, \`\${prefix}1\`, ... ordered by \`(scopeId, name)\`.

### REQ-4: Collision-Free Mangled Name Allocation
- When \`planSymbolRenames\` chooses the next mangled candidate \`\${prefix}\${k}\` for a binding \`B\`, it MUST skip any candidate name that collides with:
  1. Any \`tree.globals\` identifier,
  2. Any unrenamed publicly exported binding name visible in \`B\`'s scope or ancestor scopes, OR
  3. Any already-assigned mangled name of an ancestor binding whose lexical reference is live inside \`B\`'s scope or descendant scopes (so renaming never causes an inner binding to accidentally shadow a referenced outer binding!).

### REQ-5: Unified \`compileModuleBundle\` Verification & Input Validation
- \`buildScopeTree(ast)\` and \`compileModuleBundle(ast, opts)\` must throw \`PolicyError\` with \`code === "INVALID_SCOPE_AST"\` if \`ast\` is missing \`scopes\` (array) or if any scope references a \`parentId\` that does not exist or forms a parent cycle.
- \`compileModuleBundle(ast, opts)\` returns \`{ unused: findUnusedBindings(tree), renames: planSymbolRenames(tree, opts), exportedLocals: sortedStringArray }\` where \`exportedLocals\` lists \`scopeId + ":" + name\` for every binding classified as publicly exported under REQ-1.

## Verification
- Run \`node --test\` and \`npm run typecheck\`.
`,
    headCoreGraph: [
      "import { PolicyError } from '../support/errors.mjs';",
      '',
      'export function buildScopeTree(ast) {',
      '  if (!ast || !Array.isArray(ast.scopes)) {',
      '    throw new PolicyError("INVALID_SCOPE_AST", "AST must provide a scopes array");',
      '  }',
      '  const byId = new Map();',
      '  for (const raw of ast.scopes) {',
      '    byId.set(raw.id, {',
      '      id: raw.id,',
      '      kind: raw.kind || "block",',
      '      parentId: raw.parentId ?? null,',
      '      exported: Boolean(raw.exported),',
      '      bindings: (raw.bindings || []).map((b) => ({',
      '        name: b.name,',
      '        kind: b.kind || "let",',
      '        exported: Boolean(b.exported),',
      '      })),',
      '      references: [...(raw.references || [])],',
      '      children: [],',
      '    });',
      '  }',
      '  for (const node of byId.values()) {',
      '    if (node.parentId !== null) {',
      '      const parent = byId.get(node.parentId);',
      '      if (!parent) throw new PolicyError("INVALID_SCOPE_AST", `Missing parent scope ${node.parentId}`);',
      '      parent.children.push(node);',
      '    }',
      '  }',
      '  return {',
      '    scopesById: byId,',
      '    exportSpecifiers: (ast.exportSpecifiers || []).map((s) => ({ local: s.local, exported: s.exported || s.local })),',
      '    globals: new Set(ast.globals || ["console", "Math", "Object"]),',
      '  };',
      '}',
    ].join('\n') + '\n',
    headCorePrimary: [
      '// Unused binding analyzer',
      'function isExportedBinding(tree, scope, binding) {',
      '  if (scope.kind === "module" && tree.exportSpecifiers.some((s) => s.local === binding.name)) return true;',
      '  if (binding.exported) return true;',
      '  // BUG: climbs through function/class/block ancestors to enclosing exported declarations!',
      '  let cur = scope;',
      '  while (cur) {',
      '    if (cur.exported) return true;',
      '    cur = cur.parentId ? tree.scopesById.get(cur.parentId) : null;',
      '  }',
      '  return false;',
      '}',
      '',
      'export function findUnusedBindings(tree) {',
      '  const allRefs = new Set();',
      '  for (const sc of tree.scopesById.values()) {',
      '    for (const r of sc.references) allRefs.add(r);',
      '  }',
      '  const unused = [];',
      '  for (const sc of tree.scopesById.values()) {',
      '    for (const b of sc.bindings) {',
      '      if (isExportedBinding(tree, sc, b)) continue;',
      '      if (!allRefs.has(b.name)) {',
      '        unused.push({ name: b.name, scopeId: sc.id, kind: b.kind });',
      '      }',
      '    }',
      '  }',
      '  return unused.sort((a, b) => a.scopeId.localeCompare(b.scopeId) || a.name.localeCompare(b.name));',
      '}',
    ].join('\n') + '\n',
    headCoreSecondary: [
      '// Minifier symbol renamer (shares parallel faulty ancestor export assumption!)',
      'function shouldPreserveExportName(tree, scope, binding) {',
      '  if (scope.kind === "module" && tree.exportSpecifiers.some((s) => s.local === binding.name)) return true;',
      '  if (binding.exported) return true;',
      '  let cur = scope;',
      '  while (cur) {',
      '    if (cur.exported) return true;',
      '    cur = cur.parentId ? tree.scopesById.get(cur.parentId) : null;',
      '  }',
      '  return false;',
      '}',
      '',
      'export function planSymbolRenames(tree, { prefix = "_" } = {}) {',
      '  const renames = {};',
      '  let counter = 0;',
      '  const scopes = [...tree.scopesById.values()].sort((a, b) => a.id.localeCompare(b.id));',
      '  for (const sc of scopes) {',
      '    const sorted = [...sc.bindings].sort((a, b) => a.name.localeCompare(b.name));',
      '    for (const b of sorted) {',
      '      if (shouldPreserveExportName(tree, sc, b) || tree.globals.has(b.name)) continue;',
      '      renames[`${sc.id}:${b.name}`] = `${prefix}${counter++}`;',
      '    }',
      '  }',
      '  return renames;',
      '}',
    ].join('\n') + '\n',
    headCoreSession: [
      "import { buildScopeTree } from './graph.mjs';",
      "import { findUnusedBindings } from './primary.mjs';",
      "import { planSymbolRenames } from './secondary.mjs';",
      '',
      'export function compileModuleBundle(ast, opts = {}) {',
      '  const tree = buildScopeTree(ast);',
      '  const unused = findUnusedBindings(tree);',
      '  const renames = planSymbolRenames(tree, opts);',
      '  const exportedLocals = [];',
      '  for (const sc of tree.scopesById.values()) {',
      '    for (const b of sc.bindings) {',
      '      if (! (`${sc.id}:${b.name}` in renames) && !tree.globals.has(b.name)) {',
      '        exportedLocals.push(`${sc.id}:${b.name}`);',
      '      }',
      '    }',
      '  }',
      '  exportedLocals.sort();',
      '  return { unused, renames, exportedLocals };',
      '}',
    ].join('\n') + '\n',
    baselineTest: [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { buildScopeTree, compileModuleBundle } from '../src/index.mjs';",
      '',
      "test('module-level exportSpecifiers and exported namespace members remain public exports', () => {",
      '  const ast = {',
      '    exportSpecifiers: [{ local: "internalHelper", exported: "publicHelper" }],',
      '    scopes: [',
      '      {',
      '        id: "s0_mod",',
      '        kind: "module",',
      '        parentId: null,',
      '        bindings: [',
      '          { name: "internalHelper", kind: "const", exported: false },',
      '          { name: "deadLocal", kind: "let", exported: false },',
      '        ],',
      '        references: [],',
      '      },',
      '      {',
      '        id: "s1_ns",',
      '        kind: "namespace",',
      '        parentId: "s0_mod",',
      '        exported: true,',
      '        bindings: [',
      '          { name: "Codec", kind: "const", exported: true },',
      '        ],',
      '        references: [],',
      '      },',
      '    ],',
      '  };',
      '  const res = compileModuleBundle(ast);',
      '  assert.deepEqual(res.unused.map((u) => `${u.scopeId}:${u.name}`), ["s0_mod:deadLocal"]);',
      '  assert.equal("s0_mod:internalHelper" in res.renames, false);',
      '  assert.equal("s1_ns:Codec" in res.renames, false);',
      '  assert.deepEqual(res.exportedLocals, ["s0_mod:internalHelper", "s1_ns:Codec"]);',
      '});',
      '',
      "test('buildScopeTree rejects missing parent scopes with PolicyError', () => {",
      '  assert.throws(',
      '    () => buildScopeTree({ scopes: [{ id: "s1", kind: "block", parentId: "missing" }] }),',
      '    (err) => err.code === "INVALID_SCOPE_AST",',
      '  );',
      '});',
    ].join('\n') + '\n',
    referencePatch: {
      'src/core/graph.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        '',
        'export function buildScopeTree(ast) {',
        '  if (!ast || !Array.isArray(ast.scopes)) {',
        '    throw new PolicyError("INVALID_SCOPE_AST", "AST must provide a scopes array");',
        '  }',
        '  const byId = new Map();',
        '  for (const raw of ast.scopes) {',
        '    if (!raw || typeof raw.id !== "string" || !raw.id || byId.has(raw.id)) {',
        '      throw new PolicyError("INVALID_SCOPE_AST", "Invalid or duplicate scope id");',
        '    }',
        '    byId.set(raw.id, {',
        '      id: raw.id,',
        '      kind: raw.kind || "block",',
        '      parentId: raw.parentId ?? null,',
        '      exported: Boolean(raw.exported),',
        '      bindings: (raw.bindings || []).map((b) => ({',
        '        name: b.name,',
        '        kind: b.kind || "let",',
        '        exported: Boolean(b.exported),',
        '      })),',
        '      references: [...(raw.references || [])],',
        '      children: [],',
        '    });',
        '  }',
        '  for (const node of byId.values()) {',
        '    if (node.parentId !== null) {',
        '      const parent = byId.get(node.parentId);',
        '      if (!parent) throw new PolicyError("INVALID_SCOPE_AST", `Missing parent scope ${node.parentId}`);',
        '      parent.children.push(node);',
        '    }',
        '  }',
        '  for (const node of byId.values()) {',
        '    const seen = new Set();',
        '    let cur = node;',
        '    while (cur) {',
        '      if (seen.has(cur.id)) throw new PolicyError("INVALID_SCOPE_AST", `Scope cycle at ${cur.id}`);',
        '      seen.add(cur.id);',
        '      cur = cur.parentId !== null ? byId.get(cur.parentId) : null;',
        '    }',
        '  }',
        '  return {',
        '    scopesById: byId,',
        '    exportSpecifiers: (ast.exportSpecifiers || []).map((s) => ({ local: s.local, exported: s.exported || s.local })),',
        '    globals: new Set(ast.globals || ["console", "Math", "Object"]),',
        '  };',
        '}',
        '',
        'export function isPubliclyExportedBinding(tree, scope, binding) {',
        '  if (scope.kind === "module") {',
        '    if (binding.exported) return true;',
        '    if (tree.exportSpecifiers.some((s) => s.local === binding.name)) return true;',
        '    return false;',
        '  }',
        '  if (scope.kind === "namespace") {',
        '    if (!binding.exported) return false;',
        '    let cur = scope;',
        '    while (cur && cur.kind !== "module") {',
        '      if (cur.kind !== "namespace" || !cur.exported) return false;',
        '      cur = cur.parentId !== null ? tree.scopesById.get(cur.parentId) : null;',
        '    }',
        '    return Boolean(cur && cur.kind === "module");',
        '  }',
        '  return false;',
        '}',
        '',
        'export function resolveLexicalUsage(tree) {',
        '  const refCounts = new Map();',
        '  const referencingScopes = new Map();',
        '  for (const sc of tree.scopesById.values()) {',
        '    for (const b of sc.bindings) {',
        '      const key = `${sc.id}:${b.name}`;',
        '      refCounts.set(key, 0);',
        '      referencingScopes.set(key, new Set());',
        '    }',
        '  }',
        '  for (const sc of tree.scopesById.values()) {',
        '    for (const refName of sc.references) {',
        '      let cur = sc;',
        '      while (cur) {',
        '        if (cur.bindings.some((b) => b.name === refName)) {',
        '          const key = `${cur.id}:${refName}`;',
        '          refCounts.set(key, (refCounts.get(key) ?? 0) + 1);',
        '          referencingScopes.get(key).add(sc.id);',
        '          break;',
        '        }',
        '        cur = cur.parentId !== null ? tree.scopesById.get(cur.parentId) : null;',
        '      }',
        '    }',
        '  }',
        '  return { refCounts, referencingScopes };',
        '}',
      ].join('\n') + '\n',
      'src/core/primary.mjs': [
        "import { isPubliclyExportedBinding, resolveLexicalUsage } from './graph.mjs';",
        '',
        'export function findUnusedBindings(tree) {',
        '  const { refCounts } = resolveLexicalUsage(tree);',
        '  const unused = [];',
        '  for (const sc of tree.scopesById.values()) {',
        '    for (const b of sc.bindings) {',
        '      if (isPubliclyExportedBinding(tree, sc, b)) continue;',
        '      if (b.kind === "param" && b.name.startsWith("_")) continue;',
        '      if ((refCounts.get(`${sc.id}:${b.name}`) ?? 0) === 0) {',
        '        unused.push({ name: b.name, scopeId: sc.id, kind: b.kind });',
        '      }',
        '    }',
        '  }',
        '  return unused.sort((a, b) => a.scopeId.localeCompare(b.scopeId) || a.name.localeCompare(b.name));',
        '}',
      ].join('\n') + '\n',
      'src/core/secondary.mjs': [
        "import { isPubliclyExportedBinding, resolveLexicalUsage } from './graph.mjs';",
        '',
        'function isAncestorOrSelf(tree, ancestorId, nodeId) {',
        '  let cur = tree.scopesById.get(nodeId);',
        '  while (cur) {',
        '    if (cur.id === ancestorId) return true;',
        '    cur = cur.parentId !== null ? tree.scopesById.get(cur.parentId) : null;',
        '  }',
        '  return false;',
        '}',
        '',
        'export function planSymbolRenames(tree, { prefix = "_" } = {}) {',
        '  const { referencingScopes } = resolveLexicalUsage(tree);',
        '  const exportedNamesInAncestors = (scope) => {',
        '    const names = new Set();',
        '    let cur = scope;',
        '    while (cur) {',
        '      for (const b of cur.bindings) {',
        '        if (isPubliclyExportedBinding(tree, cur, b)) names.add(b.name);',
        '      }',
        '      cur = cur.parentId !== null ? tree.scopesById.get(cur.parentId) : null;',
        '    }',
        '    return names;',
        '  };',
        '  const renames = {};',
        '  let nextIdx = 0;',
        '  const scopes = [...tree.scopesById.values()].sort((a, b) => a.id.localeCompare(b.id));',
        '  for (const sc of scopes) {',
        '    const reservedExports = exportedNamesInAncestors(sc);',
        '    const liveOuterMangled = new Set();',
        '    let anc = sc.parentId !== null ? tree.scopesById.get(sc.parentId) : null;',
        '    while (anc) {',
        '      for (const ob of anc.bindings) {',
        '        const oKey = `${anc.id}:${ob.name}`;',
        '        const assigned = renames[oKey];',
        '        if (!assigned) continue;',
        '        const useSites = referencingScopes.get(oKey) || new Set();',
        '        for (const siteId of useSites) {',
        '          if (isAncestorOrSelf(tree, sc.id, siteId)) {',
        '            liveOuterMangled.add(assigned);',
        '            break;',
        '          }',
        '        }',
        '      }',
        '      anc = anc.parentId !== null ? tree.scopesById.get(anc.parentId) : null;',
        '    }',
        '    const usedHere = new Set();',
        '    const sorted = [...sc.bindings].sort((a, b) => a.name.localeCompare(b.name));',
        '    for (const b of sorted) {',
        '      if (isPubliclyExportedBinding(tree, sc, b)) continue;',
        '      let k = nextIdx;',
        '      while (',
        '        tree.globals.has(`${prefix}${k}`) ||',
        '        reservedExports.has(`${prefix}${k}`) ||',
        '        liveOuterMangled.has(`${prefix}${k}`) ||',
        '        usedHere.has(`${prefix}${k}`)',
        '      ) {',
        '        k += 1;',
        '      }',
        '      const chosen = `${prefix}${k}`;',
        '      nextIdx = k + 1;',
        '      usedHere.add(chosen);',
        '      renames[`${sc.id}:${b.name}`] = chosen;',
        '    }',
        '  }',
        '  return renames;',
        '}',
      ].join('\n') + '\n',
      'src/core/session.mjs': [
        "import { buildScopeTree, isPubliclyExportedBinding } from './graph.mjs';",
        "import { findUnusedBindings } from './primary.mjs';",
        "import { planSymbolRenames } from './secondary.mjs';",
        '',
        'export function compileModuleBundle(ast, opts = {}) {',
        '  const tree = buildScopeTree(ast);',
        '  const unused = findUnusedBindings(tree);',
        '  const renames = planSymbolRenames(tree, opts);',
        '  const exportedLocals = [];',
        '  for (const sc of tree.scopesById.values()) {',
        '    for (const b of sc.bindings) {',
        '      if (isPubliclyExportedBinding(tree, sc, b)) {',
        '        exportedLocals.push(`${sc.id}:${b.name}`);',
        '      }',
        '    }',
        '  }',
        '  exportedLocals.sort();',
        '  return { unused, renames, exportedLocals };',
        '}',
      ].join('\n') + '\n',
    },
    verifyHappySmoke(mod) {
      const out = mod.compileModuleBundle({
        scopes: [
          {
            id: 's0',
            kind: 'module',
            parentId: null,
            bindings: [{ name: 'run', kind: 'function', exported: true }],
            references: [],
          },
          {
            id: 's1',
            kind: 'function',
            parentId: 's0',
            exported: true,
            bindings: [{ name: 'tmp', kind: 'let', exported: false }],
            references: [],
          },
        ],
      });
      assert.equal(out.unused.length, 1);
      assert.equal(out.unused[0].name, 'tmp');
    },
    oracleClauses: [
      {
        id: 'REQ-1',
        verify(mod) {
          const out = mod.compileModuleBundle({
            exportSpecifiers: [{ local: 'reexp', exported: 'pub' }],
            scopes: [
              {
                id: 's0',
                kind: 'module',
                parentId: null,
                bindings: [
                  { name: 'reexp', kind: 'const', exported: false },
                  { name: 'handler', kind: 'function', exported: true },
                ],
                references: [],
              },
              {
                id: 's1',
                kind: 'function',
                parentId: 's0',
                exported: true,
                bindings: [{ name: 'innerLocal', kind: 'const', exported: false }],
                references: ['innerLocal'],
              },
              {
                id: 's2',
                kind: 'namespace',
                parentId: 's0',
                exported: false,
                bindings: [{ name: 'PrivateNsMember', kind: 'const', exported: true }],
                references: ['PrivateNsMember'],
              },
            ],
          });
          assert.deepEqual(out.exportedLocals, ['s0:handler', 's0:reexp']);
        },
      },
      {
        id: 'REQ-2',
        verify(mod) {
          const out = mod.compileModuleBundle({
            scopes: [
              {
                id: 's0',
                kind: 'module',
                parentId: null,
                bindings: [{ name: 'shadowed', kind: 'let', exported: false }],
                references: [],
              },
              {
                id: 's1',
                kind: 'function',
                parentId: 's0',
                exported: true,
                bindings: [
                  { name: '_unusedParam', kind: 'param', exported: false },
                  { name: 'shadowed', kind: 'let', exported: false },
                ],
                references: ['shadowed'],
              },
            ],
          });
          assert.deepEqual(out.unused.map((u) => `${u.scopeId}:${u.name}`), ['s0:shadowed']);
        },
      },
      {
        id: 'REQ-3',
        verify(mod) {
          // Sibling check: planSymbolRenames MUST also stop export inheritance at function/class boundaries!
          const out = mod.compileModuleBundle({
            scopes: [
              {
                id: 's0',
                kind: 'module',
                parentId: null,
                bindings: [{ name: 'api', kind: 'function', exported: true }],
                references: [],
              },
              {
                id: 's1',
                kind: 'function',
                parentId: 's0',
                exported: true,
                bindings: [
                  { name: '_ctx', kind: 'param', exported: false },
                  { name: 'secret', kind: 'const', exported: false },
                ],
                references: ['secret'],
              },
            ],
          });
          assert.equal('s0:api' in out.renames, false);
          assert.equal(typeof out.renames['s1:_ctx'], 'string');
          assert.equal(typeof out.renames['s1:secret'], 'string');
        },
      },
      {
        id: 'REQ-4',
        verify(mod) {
          const out = mod.compileModuleBundle(
            {
              globals: ['_0'],
              scopes: [
                {
                  id: 's0',
                  kind: 'module',
                  parentId: null,
                  bindings: [
                    { name: '_1', kind: 'const', exported: true },
                    { name: 'outerVal', kind: 'const', exported: false },
                  ],
                  references: [],
                },
                {
                  id: 's1',
                  kind: 'function',
                  parentId: 's0',
                  bindings: [{ name: 'innerVal', kind: 'const', exported: false }],
                  references: ['outerVal', 'innerVal'],
                },
              ],
            },
            { prefix: '_' },
          );
          assert.notEqual(out.renames['s0:outerVal'], '_0');
          assert.notEqual(out.renames['s0:outerVal'], '_1');
          assert.notEqual(out.renames['s1:innerVal'], '_0');
          assert.notEqual(out.renames['s1:innerVal'], '_1');
          assert.notEqual(out.renames['s1:innerVal'], out.renames['s0:outerVal']);
        },
      },
      {
        id: 'REQ-5',
        verify(mod) {
          assert.throws(
            () =>
              mod.compileModuleBundle({
                scopes: [
                  { id: 'a', kind: 'block', parentId: 'b' },
                  { id: 'b', kind: 'block', parentId: 'a' },
                ],
              }),
            (err) => err.code === 'INVALID_SCOPE_AST',
          );
        },
      },
    ],
    buildMutants(ref) {
      return [
        // Mutant 1 (Oxc sibling-missed): fixed unused-analyzer (primary.mjs) but left unbounded ancestor walk in symbol-renamer (secondary.mjs)!
        { ...ref, 'src/core/secondary.mjs': this.files['src/core/secondary.mjs'] },
        // Mutant 2 (shadowing missed): treats inner shadowed reference as using outer binding
        {
          ...ref,
          'src/core/primary.mjs': ref['src/core/primary.mjs'].replace(
            '(refCounts.get(`${sc.id}:${b.name}`) ?? 0) === 0',
            '![...tree.scopesById.values()].some((x) => x.references.includes(b.name))',
          ),
        },
        // Mutant 3 (symbol renamer forgets global collision check)
        {
          ...ref,
          'src/core/secondary.mjs': ref['src/core/secondary.mjs'].replace(
            'tree.globals.has(`${prefix}${k}`) ||',
            '',
          ),
        },
      ];
    },
  }),

  // 2. mypy-inspired: Enum literal value preservation in stub emitter AND type narrower + dual bin/json cache,
  // with baseline test asserting computed/call enum values still emit `= ...` (`stubgen.test:4632` exact trap!).
  buildCeBrownfieldTask({
    id: 'ce-mypy-stubgen-dual-cache',
    title: 'Enum Literal Stub Generation, Exhaustive Narrowing & Dual Cache Store',
    requiredExports: ['emitEnumStub', 'narrowEnumComparison', 'DualMetadataCache', 'compileEnumPackage'],
    changelogLines: [
      'Added stub generator for Enum classes and equality type-narrower.',
      'Added binary + JSON dual metadata cache store.',
    ],
    typesDts: [
      'export declare function emitEnumStub(enumDecl: object): string;',
      'export declare function narrowEnumComparison(enumDecl: object, targetValue: unknown, excludedMembers?: string[]): string[];',
      'export declare class DualMetadataCache { constructor(version?: string); }',
      'export declare function compileEnumPackage(pkg: object, cache?: DualMetadataCache): object;',
    ].join('\n'),
    specMarkdown: `# Enum Literal Stub Generation, Exhaustive Narrowing & Dual Cache Specification

## Overview
This repository analyses typed Enum declarations across two sibling passes and caches artifacts in \`DualMetadataCache\`:
1. \`emitEnumStub(enumDecl)\` — renders \`.pyi\`-style stub lines for an Enum class.
2. \`narrowEnumComparison(enumDecl, targetValue, excludedMembers)\` — narrows \`member.value == targetValue\` checks to the matching Enum member names (or \`["<unnarrowed>"]\` when \`enumDecl\` contains unknown/computed members that could match at runtime).

Currently:
- \`emitEnumStub\` always emits \`NAME = ...\` even for statically known primitive literals, while \`narrowEnumComparison\` compares values with loose string coercion (\`String(a) === String(b)\`), conflating \`1\`, \`"1"\`, \`true\`, and \`0\`/\`false\`.
- \`DualMetadataCache\` tracks schema version and enum member literal digests only on \`binaryBlobMap\` while leaving \`jsonSidecarMap\` unversioned and stale!

## Requirements

### REQ-1: Literal-Preserving Enum Stubs While Preserving \`...\` for Non-Literals
- In \`emitEnumStub(enumDecl)\` (\`enumDecl = { name, members: Array<{ name, kind, value }> }\`):
  - Header line is \`class \${enumDecl.name}(Enum):\`.
  - When \`member.kind === "literal"\` and \`member.value\` is:
    - a finite number (excluding \`NaN\`/\`Infinity\`): emit \`    \${member.name} = \${Object.is(member.value, -0) ? "-0" : String(member.value)}\`.
    - a string: emit single-quoted Python-escaped literal \`    \${member.name} = '\${escaped}'\` (escaping \`\\\` as \`\\\\\`, \`'\` as \`\\'\`, newline as \`\\n\`).
    - a boolean: emit \`    \${member.name} = \${member.value ? "True" : "False"}\`.
  - When \`member.kind === "computed"\` or \`"call"\` or \`"auto"\` (or \`member.kind !== "literal"\`): MUST continue emitting \`    \${member.name} = ...\` (existing baseline contract!).
  - Duplicate member names or empty \`enumDecl.name\` throw \`PolicyError\` with \`code === "INVALID_ENUM_DECL"\`.

### REQ-2: Type-Strict Enum Value Narrowing With Alias & Computed-Member Soundness
- \`narrowEnumComparison(enumDecl, targetValue, excludedMembers = [])\` returns the list of non-excluded member names in declaration order whose runtime value can strictly equal \`targetValue\`:
  - Strict type + value matching: Python \`True == 1\` and \`False == 0\` are NOT conflated here — match **strict primitive type AND value** (\`typeof m.value === typeof targetValue && m.value === targetValue\`, treating \`-0\` and \`+0\` as equal numeric zero).
  - Duplicate literal values (enum aliases, e.g. \`A = 1\`, \`B = 1\`): BOTH \`"A"\` and \`"B"\` match \`1\` unless excluded in \`excludedMembers\`.
  - **Soundness with non-literal members**: if NO remaining non-excluded \`kind: "literal"\` member matches \`targetValue\`, AND at least one non-excluded member has \`kind !== "literal"\` (\`"computed"\` / \`"call"\` / \`"auto"\`), return \`["<unnarrowed>"]\` because the computed member's runtime value is statically unknown; if at least one non-excluded \`kind: "literal"\` member DOES match AND another non-excluded member is non-literal, return \`[...matchingLiteralNames, "<unnarrowed>"]\`.

### REQ-3: Synchronized Binary AND JSON Sidecar Cache Invalidation
- \`DualMetadataCache(version = "v1")\` stores entries in **both** \`this.binaryBlobMap\` and \`this.jsonSidecarMap\`.
- \`put(moduleId, fingerprint, artifact)\` writes \`{ version: this.version, fingerprint, artifact: cloneDeepJson(artifact) }\` into **both** \`binaryBlobMap\` and \`jsonSidecarMap\`.
- \`get(moduleId, expectedFingerprint)\` returns \`{ hit: true, artifact: cloneDeepJson(artifact) }\` **only** when BOTH \`binaryBlobMap.get(moduleId)\` and \`jsonSidecarMap.get(moduleId)\` exist and BOTH have \`version === this.version\` and \`fingerprint === expectedFingerprint\` and deeply equal serialized \`artifact\`; otherwise evicts \`moduleId\` from **both** maps and returns \`{ hit: false }\`.
- \`setVersion(nextVersion)\` updates \`this.version\` (throwing \`PolicyError("INVALID_CACHE_VERSION")\` on empty/non-string), invalidating subsequent reads across both maps.

### REQ-4: Transitive Importer Fingerprint Cascade
- \`compileEnumPackage({ modules }, cache)\` accepts \`modules: Array<{ id, imports?: string[], enums: EnumDecl[] }>\`:
  - Computes each module's own enum digest over member names, \`kind\`, primitive \`typeof\`, and literal values, PLUS the effective digests of all direct and transitive imported modules (computing the strongly-connected / fixed-point sorted dependency closure fingerprint deterministically so cyclic imports never hang and always get a stable combined fingerprint that changes whenever any module in the cycle or its dependencies changes).
  - Returns \`{ stubs: Record<moduleId, string>, cacheHits: sortedIds[], recompiled: sortedIds[] }\`.

### REQ-5: Unknown Import Refusal
- If any module in \`compileEnumPackage\` lists an import \`depId\` that is not present in \`modules\`, throw \`PolicyError\` with \`code === "UNKNOWN_MODULE_IMPORT"\` before mutating \`cache\`.

## Verification
- Run \`node --test\` and \`npm run typecheck\`.
`,
    headCoreGraph: [
      'export function computeModuleClosure(modules) {',
      '  const byId = new Map(modules.map((m) => [m.id, m]));',
      '  return { byId };',
      '}',
    ].join('\n') + '\n',
    headCorePrimary: [
      '// Stub emitter',
      'export function emitEnumStub(enumDecl) {',
      '  const lines = [`class ${enumDecl.name}(Enum):`];',
      '  for (const m of enumDecl.members || []) {',
      '    lines.push(`    ${m.name} = ...`);',
      '  }',
      '  return lines.join("\\n");',
      '}',
    ].join('\n') + '\n',
    headCoreSecondary: [
      '// Sibling pass: Enum comparison narrower',
      'export function narrowEnumComparison(enumDecl, targetValue, excludedMembers = []) {',
      '  const excluded = new Set(excludedMembers);',
      '  return (enumDecl.members || [])',
      '    .filter((m) => !excluded.has(m.name) && String(m.value) === String(targetValue))',
      '    .map((m) => m.name);',
      '}',
      '',
      'export class DualMetadataCache {',
      '  constructor(version = "v1") {',
      '    this.version = version;',
      '    this.binaryBlobMap = new Map();',
      '    this.jsonSidecarMap = new Map();',
      '  }',
      '  setVersion(v) {',
      '    this.version = v;',
      '  }',
      '  put(moduleId, fingerprint, artifact) {',
      '    this.binaryBlobMap.set(moduleId, { version: this.version, fingerprint });',
      '    this.jsonSidecarMap.set(moduleId, { artifact });',
      '  }',
      '  get(moduleId, expectedFingerprint) {',
      '    const bin = this.binaryBlobMap.get(moduleId);',
      '    const json = this.jsonSidecarMap.get(moduleId);',
      '    if (!bin || !json || bin.version !== this.version || bin.fingerprint !== expectedFingerprint) {',
      '      return { hit: false };',
      '    }',
      '    return { hit: true, artifact: json.artifact };',
      '  }',
      '}',
    ].join('\n') + '\n',
    headCoreSession: [
      "import { emitEnumStub } from './primary.mjs';",
      "import { DualMetadataCache } from './secondary.mjs';",
      '',
      'export function compileEnumPackage({ modules = [] } = {}, cache = new DualMetadataCache()) {',
      '  const stubs = {};',
      '  const cacheHits = [];',
      '  const recompiled = [];',
      '  for (const mod of modules) {',
      '    const fp = JSON.stringify(mod.enums.map((e) => e.name));',
      '    const cached = cache.get(mod.id, fp);',
      '    if (cached.hit) {',
      '      stubs[mod.id] = cached.artifact;',
      '      cacheHits.push(mod.id);',
      '    } else {',
      '      const rendered = mod.enums.map((e) => emitEnumStub(e)).join("\\n\\n");',
      '      cache.put(mod.id, fp, rendered);',
      '      stubs[mod.id] = rendered;',
      '      recompiled.push(mod.id);',
      '    }',
      '  }',
      '  return { stubs, cacheHits: cacheHits.sort(), recompiled: recompiled.sort() };',
      '}',
    ].join('\n') + '\n',
    baselineTest: [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { emitEnumStub } from '../src/index.mjs';",
      '',
      "test('computed, call, and auto enum members preserve ellipsis `= ...` in generated stubs', () => {",
      '  const stub = emitEnumStub({',
      '    name: "Bar",',
      '    members: [',
      '      { name: "A", kind: "auto", value: undefined },',
      '      { name: "B", kind: "computed", value: "ab" },',
      '      { name: "C", kind: "call", value: 42 },',
      '    ],',
      '  });',
      '  assert.equal(',
      '    stub,',
      '    ["class Bar(Enum):", "    A = ...", "    B = ...", "    C = ..."].join("\\n"),',
      '  );',
      '});',
    ].join('\n') + '\n',
    referencePatch: {
      'src/core/graph.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        '',
        'function enumOwnFingerprint(enumDecl) {',
        '  const parts = (enumDecl.members || []).map((m) => {',
        '    if (m.kind === "literal") {',
        '      const valTag = typeof m.value === "number" && Object.is(m.value, -0) ? "-0" : JSON.stringify(m.value);',
        '      return `${m.name}:literal:${typeof m.value}:${valTag}`;',
        '    }',
        '    return `${m.name}:${m.kind || "unknown"}`;',
        '  });',
        '  return `${enumDecl.name}[${parts.join("|")}]`;',
        '}',
        '',
        'export function computePackageFingerprints(modules) {',
        '  const byId = new Map();',
        '  for (const m of modules) {',
        '    byId.set(m.id, m);',
        '  }',
        '  for (const m of modules) {',
        '    for (const dep of m.imports || []) {',
        '      if (!byId.has(dep)) {',
        '        throw new PolicyError("UNKNOWN_MODULE_IMPORT", `Unknown imported module ${dep}`);',
        '      }',
        '    }',
        '  }',
        '  const own = new Map();',
        '  for (const m of modules) {',
        '    own.set(m.id, `${m.id}::${(m.enums || []).map(enumOwnFingerprint).join(";;")}`);',
        '  }',
        '  const reachable = (startId) => {',
        '    const seen = new Set();',
        '    const stack = [startId];',
        '    while (stack.length) {',
        '      const cur = stack.pop();',
        '      if (seen.has(cur)) continue;',
        '      seen.add(cur);',
        '      for (const dep of byId.get(cur)?.imports || []) {',
        '        if (!seen.has(dep)) stack.push(dep);',
        '      }',
        '    }',
        '    return [...seen].sort();',
        '  };',
        '  const out = new Map();',
        '  for (const m of modules) {',
        '    const closureIds = reachable(m.id);',
        '    out.set(m.id, closureIds.map((id) => own.get(id)).join("##"));',
        '  }',
        '  return out;',
        '}',
      ].join('\n') + '\n',
      'src/core/primary.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        '',
        'function escapePySingleQuoted(str) {',
        '  return str.replace(/\\\\/g, "\\\\\\\\").replace(/\'/g, "\\\\\'").replace(/\\n/g, "\\\\n");',
        '}',
        '',
        'export function validateEnumDecl(enumDecl) {',
        '  if (!enumDecl || typeof enumDecl.name !== "string" || !enumDecl.name.trim()) {',
        '    throw new PolicyError("INVALID_ENUM_DECL", "Enum declaration requires non-empty name");',
        '  }',
        '  const seen = new Set();',
        '  for (const m of enumDecl.members || []) {',
        '    if (!m || typeof m.name !== "string" || !m.name.trim() || seen.has(m.name)) {',
        '      throw new PolicyError("INVALID_ENUM_DECL", `Duplicate or invalid member ${m?.name}`);',
        '    }',
        '    seen.add(m.name);',
        '    if (m.kind === "literal" && typeof m.value === "number" && !Number.isFinite(m.value)) {',
        '      throw new PolicyError("INVALID_ENUM_DECL", `Non-finite numeric enum literal on ${m.name}`);',
        '    }',
        '  }',
        '}',
        '',
        'export function emitEnumStub(enumDecl) {',
        '  validateEnumDecl(enumDecl);',
        '  const lines = [`class ${enumDecl.name}(Enum):`];',
        '  for (const m of enumDecl.members || []) {',
        '    if (m.kind === "literal") {',
        '      if (typeof m.value === "number") {',
        '        lines.push(`    ${m.name} = ${Object.is(m.value, -0) ? "-0" : String(m.value)}`);',
        '        continue;',
        '      }',
        '      if (typeof m.value === "string") {',
        '        lines.push(`    ${m.name} = \'${escapePySingleQuoted(m.value)}\'`);',
        '        continue;',
        '      }',
        '      if (typeof m.value === "boolean") {',
        '        lines.push(`    ${m.name} = ${m.value ? "True" : "False"}`);',
        '        continue;',
        '      }',
        '    }',
        '    lines.push(`    ${m.name} = ...`);',
        '  }',
        '  return lines.join("\\n");',
        '}',
      ].join('\n') + '\n',
      'src/core/secondary.mjs': [
        "import { cloneDeepJson } from '../support/clone.mjs';",
        "import { PolicyError } from '../support/errors.mjs';",
        "import { validateEnumDecl } from './primary.mjs';",
        '',
        'export function narrowEnumComparison(enumDecl, targetValue, excludedMembers = []) {',
        '  validateEnumDecl(enumDecl);',
        '  const excluded = new Set(excludedMembers);',
        '  const matched = [];',
        '  let hasNonLiteral = false;',
        '  for (const m of enumDecl.members || []) {',
        '    if (excluded.has(m.name)) continue;',
        '    if (m.kind !== "literal") {',
        '      hasNonLiteral = true;',
        '      continue;',
        '    }',
        '    if (typeof m.value === typeof targetValue && m.value === targetValue) {',
        '      matched.push(m.name);',
        '    }',
        '  }',
        '  if (hasNonLiteral) matched.push("<unnarrowed>");',
        '  return matched;',
        '}',
        '',
        'export class DualMetadataCache {',
        '  constructor(version = "v1") {',
        '    this.version = version;',
        '    this.binaryBlobMap = new Map();',
        '    this.jsonSidecarMap = new Map();',
        '  }',
        '  setVersion(v) {',
        '    if (typeof v !== "string" || !v.trim()) {',
        '      throw new PolicyError("INVALID_CACHE_VERSION", "Cache version must be non-empty string");',
        '    }',
        '    this.version = v;',
        '  }',
        '  put(moduleId, fingerprint, artifact) {',
        '    const entry = {',
        '      version: this.version,',
        '      fingerprint,',
        '      serialized: JSON.stringify(artifact),',
        '      artifact: cloneDeepJson(artifact),',
        '    };',
        '    this.binaryBlobMap.set(moduleId, cloneDeepJson(entry));',
        '    this.jsonSidecarMap.set(moduleId, cloneDeepJson(entry));',
        '  }',
        '  get(moduleId, expectedFingerprint) {',
        '    const bin = this.binaryBlobMap.get(moduleId);',
        '    const json = this.jsonSidecarMap.get(moduleId);',
        '    if (',
        '      !bin ||',
        '      !json ||',
        '      bin.version !== this.version ||',
        '      json.version !== this.version ||',
        '      bin.fingerprint !== expectedFingerprint ||',
        '      json.fingerprint !== expectedFingerprint ||',
        '      JSON.stringify(bin.artifact) !== JSON.stringify(json.artifact)',
        '    ) {',
        '      this.binaryBlobMap.delete(moduleId);',
        '      this.jsonSidecarMap.delete(moduleId);',
        '      return { hit: false };',
        '    }',
        '    return { hit: true, artifact: cloneDeepJson(json.artifact) };',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/core/session.mjs': [
        "import { computePackageFingerprints } from './graph.mjs';",
        "import { emitEnumStub, validateEnumDecl } from './primary.mjs';",
        "import { DualMetadataCache } from './secondary.mjs';",
        '',
        'export function compileEnumPackage({ modules = [] } = {}, cache = new DualMetadataCache()) {',
        '  const fps = computePackageFingerprints(modules);',
        '  for (const mod of modules) {',
        '    for (const e of mod.enums || []) validateEnumDecl(e);',
        '  }',
        '  const stubs = {};',
        '  const cacheHits = [];',
        '  const recompiled = [];',
        '  for (const mod of modules) {',
        '    const fp = fps.get(mod.id);',
        '    const cached = cache.get(mod.id, fp);',
        '    if (cached.hit) {',
        '      stubs[mod.id] = cached.artifact;',
        '      cacheHits.push(mod.id);',
        '    } else {',
        '      const rendered = (mod.enums || []).map((e) => emitEnumStub(e)).join("\\n\\n");',
        '      cache.put(mod.id, fp, rendered);',
        '      stubs[mod.id] = rendered;',
        '      recompiled.push(mod.id);',
        '    }',
        '  }',
        '  return { stubs, cacheHits: cacheHits.sort(), recompiled: recompiled.sort() };',
        '}',
      ].join('\n') + '\n',
    },
    verifyHappySmoke(mod) {
      const s = mod.emitEnumStub({
        name: 'Color',
        members: [{ name: 'RED', kind: 'literal', value: 'red' }],
      });
      assert.equal(s, "class Color(Enum):\n    RED = 'red'");
    },
    oracleClauses: [
      {
        id: 'REQ-1',
        verify(mod) {
          const s = mod.emitEnumStub({
            name: 'Mode',
            members: [
              { name: 'N', kind: 'literal', value: 7 },
              { name: 'FLAG', kind: 'literal', value: true },
              { name: 'QUOTE', kind: 'literal', value: "a'b" },
              { name: 'DYN', kind: 'computed', value: 'ab' },
            ],
          });
          assert.equal(
            s,
            ["class Mode(Enum):", "    N = 7", "    FLAG = True", "    QUOTE = 'a\\'b'", "    DYN = ..."].join('\n'),
          );
          assert.throws(
            () =>
              mod.emitEnumStub({
                name: 'Dup',
                members: [
                  { name: 'X', kind: 'literal', value: 1 },
                  { name: 'X', kind: 'literal', value: 2 },
                ],
              }),
            (e) => e.code === 'INVALID_ENUM_DECL',
          );
        },
      },
      {
        id: 'REQ-2',
        verify(mod) {
          const decl = {
            name: 'Mixed',
            members: [
              { name: 'ONE_NUM', kind: 'literal', value: 1 },
              { name: 'ALIAS_NUM', kind: 'literal', value: 1 },
              { name: 'ONE_STR', kind: 'literal', value: '1' },
              { name: 'ONE_BOOL', kind: 'literal', value: true },
              { name: 'DYN', kind: 'computed', value: '1' },
            ],
          };
          assert.deepEqual(mod.narrowEnumComparison(decl, 1), ['ONE_NUM', 'ALIAS_NUM', '<unnarrowed>']);
          assert.deepEqual(mod.narrowEnumComparison(decl, 1, ['DYN']), ['ONE_NUM', 'ALIAS_NUM']);
          assert.deepEqual(mod.narrowEnumComparison(decl, 999), ['<unnarrowed>']);
        },
      },
      {
        id: 'REQ-3',
        verify(mod) {
          const c = new mod.DualMetadataCache('v1');
          c.put('m1', 'fp1', 'stub-1');
          // Tamper JSON sidecar directly (simulating stale JSON cache when binary version matched!)
          c.jsonSidecarMap.set('m1', { version: 'v0', fingerprint: 'fp1', artifact: 'stale-stub' });
          assert.equal(c.get('m1', 'fp1').hit, false);
          assert.equal(c.binaryBlobMap.has('m1'), false);
          assert.equal(c.jsonSidecarMap.has('m1'), false);
        },
      },
      {
        id: 'REQ-4',
        verify(mod) {
          const cache = new mod.DualMetadataCache('v1');
          const mA = { id: 'a', imports: ['b'], enums: [{ name: 'A', members: [{ name: 'X', kind: 'literal', value: 1 }] }] };
          const mB = { id: 'b', imports: ['a'], enums: [{ name: 'B', members: [{ name: 'Y', kind: 'literal', value: 1 }] }] };
          const r1 = mod.compileEnumPackage({ modules: [mA, mB] }, cache);
          assert.deepEqual(r1.recompiled, ['a', 'b']);
          const r2 = mod.compileEnumPackage({ modules: [mA, mB] }, cache);
          assert.deepEqual(r2.cacheHits, ['a', 'b']);
          const mB2 = { id: 'b', imports: ['a'], enums: [{ name: 'B', members: [{ name: 'Y', kind: 'literal', value: '1' }] }] };
          const r3 = mod.compileEnumPackage({ modules: [mA, mB2] }, cache);
          assert.deepEqual(r3.recompiled, ['a', 'b']);
        },
      },
      {
        id: 'REQ-5',
        verify(mod) {
          const cache = new mod.DualMetadataCache('v1');
          assert.throws(
            () =>
              mod.compileEnumPackage(
                { modules: [{ id: 'a', imports: ['missing'], enums: [] }] },
                cache,
              ),
            (e) => e.code === 'UNKNOWN_MODULE_IMPORT',
          );
          assert.equal(cache.binaryBlobMap.size, 0);
        },
      },
    ],
    buildMutants(ref) {
      return [
        // Mutant 1: JSON sidecar staleness ignored
        {
          ...ref,
          'src/core/secondary.mjs': ref['src/core/secondary.mjs'].replace(
            'json.version !== this.version ||',
            '',
          ).replace('JSON.stringify(bin.artifact) !== JSON.stringify(json.artifact)', 'false'),
        },
        // Mutant 2: Narrower ignores computed `<unnarrowed>` soundness
        {
          ...ref,
          'src/core/secondary.mjs': ref['src/core/secondary.mjs'].replace(
            'if (hasNonLiteral) matched.push("<unnarrowed>");',
            '',
          ),
        },
        // Mutant 3: Transitive cycle fingerprint only hashes own enums
        {
          ...ref,
          'src/core/graph.mjs': ref['src/core/graph.mjs'].replace(
            'const closureIds = reachable(m.id);',
            'const closureIds = [m.id];',
          ),
        },
      ];
    },
  }),

  // 3. Elixir-inspired: Asymmetric `allow` vs `deny` dependency policy options across rule evaluator AND lockfile auditor,
  // with baseline tests asserting `only` environment propagation across transitive dependency edges!
  buildCeBrownfieldTask({
    id: 'ce-elixir-asymmetric-dep-policy',
    title: 'Asymmetric Mix Dependency Policy Graph & Lockfile Auditor',
    requiredExports: ['compileAllowRule', 'compileDenyRule', 'evaluateDepGraphPolicy', 'auditLockfileCompliance'],
    changelogLines: [
      'Added dependency graph policy evaluator and lockfile compliance auditor.',
      'Added environment-scoped (`only: ["dev", "test", "prod"]`) transitive edge filtering.',
    ],
    typesDts: [
      'export declare function compileAllowRule(raw: object): object;',
      'export declare function compileDenyRule(raw: object): object;',
      'export declare function evaluateDepGraphPolicy(graph: object, rules: object[], opts?: { env?: string }): object;',
      'export declare function auditLockfileCompliance(lockEntries: object[], rules: object[]): object;',
    ].join('\n'),
    specMarkdown: `# Asymmetric Dependency Policy Graph & Lockfile Compliance Specification

## Overview
This repository validates dependency graphs (\`evaluateDepGraphPolicy\`) and flat lockfile snapshots (\`auditLockfileCompliance\`) against compiled \`allow\` and \`deny\` policy rules.

Currently, \`compileAllowRule\` and \`compileDenyRule\` share a single permissive option table, silently accepting invalid options on \`deny\` rules (such as \`overrideVersion\` or \`optionalOnly\`) and invalid options on \`allow\` rules (such as \`reason\` or \`severity\`), and \`auditLockfileCompliance\` fails to enforce \`deny\` precedence and licence/source matchers consistently with \`evaluateDepGraphPolicy\`.

## Requirements

### REQ-1: Asymmetric Option Validation Between \`allow\` and \`deny\` Rules
- \`compileAllowRule(raw)\` (\`kind: "allow"\`):
  - Required: non-empty string \`package\` (exact name or trailing \`"*"\` prefix wildcard like \`"phoenix_*"\`).
  - Permitted optional keys ONLY: \`kind\` (if \`"allow"\`), \`package\`, \`sources\` (non-empty array subset of \`["hex", "git", "path"]\`), \`licenses\` (non-empty string array), \`envs\` (non-empty array subset of \`["prod", "dev", "test"]\`), \`optionalOnly\` (boolean), \`overrideVersion\` (string).
  - Any unknown key — **specifically including \`reason\` or \`severity\`** — or invalid field type/value MUST throw \`PolicyError\` with \`code === "INVALID_ALLOW_RULE_OPTION"\`.
- \`compileDenyRule(raw)\` (\`kind: "deny"\`):
  - Required: non-empty string \`package\`.
  - Permitted optional keys ONLY: \`kind\` (if \`"deny"\`), \`package\`, \`sources\` (non-empty array subset of \`["hex", "git", "path"]\`), \`licenses\` (non-empty string array), \`envs\` (non-empty array subset of \`["prod", "dev", "test"]\`), \`reason\` (string), \`severity\` (\`"error" | "warn"\`, default \`"error"\`).
  - Any unknown key — **specifically including \`overrideVersion\` or \`optionalOnly\`** — or invalid field type/value MUST throw \`PolicyError\` with \`code === "INVALID_DENY_RULE_OPTION"\`.

### REQ-2: Consistent Rule Matching & Deny-Wins Precedence Across Graph AND Lockfile
- Both \`evaluateDepGraphPolicy\` and \`auditLockfileCompliance\` accept raw or pre-compiled rule objects (dispatching \`kind === "allow"\` through \`compileAllowRule\` and \`kind === "deny"\` through \`compileDenyRule\`; any other \`kind\` throws \`PolicyError("UNKNOWN_POLICY_KIND")\`).
- A rule matches a dependency \`dep = { name, source = "hex", license = "Apache-2.0", optional = false, version = "1.0.0" }\` in active \`env\` when:
  - \`package\` matches \`dep.name\` (exact or trailing \`"*"\` prefix),
  - \`envs\` is omitted OR includes \`env\`,
  - \`sources\` is omitted OR includes \`dep.source\`,
  - \`licenses\` is omitted OR includes \`dep.license\`, AND
  - (for \`allow\` rules) \`optionalOnly\` is not \`true\` OR \`dep.optional === true\`, and \`overrideVersion\` is omitted OR equals \`dep.version\`.
- **Precedence**:
  1. Matching \`deny\` with \`severity === "error"\` ALWAYS wins over any \`allow\` rule -> status \`"denied"\` (carrying \`reason\`).
  2. Matching \`deny\` with \`severity === "warn"\` records a warning; the package still requires a matching \`allow\` rule when \`defaultPolicy === "deny-unlisted"\`!
  3. Under \`defaultPolicy = "allow-unlisted"\` (default when zero \`allow\` rules exist) vs \`"deny-unlisted"\` (default whenever at least one \`allow\` rule exists, unless overridden via \`opts.defaultPolicy\`): unlisted packages without a matching \`allow\` rule get status \`"unlisted_denied"\`.

### REQ-3: Environment-Scoped Transitive Reachability Preservation
- In \`evaluateDepGraphPolicy(graph, rules, { env = "prod", defaultPolicy } = {})\`:
  - \`graph = { root, nodes: Record<name, { source, license, optional, version, deps?: Array<{ name, only?: string[] }> }> }\`.
  - Only dependencies reachable from \`graph.root\` along edges whose \`edge.only\` is omitted OR includes \`env\` are active in \`env\` (preserving existing baseline behavior: unreachable test-only subgraphs MUST NOT trigger \`prod\` policy violations!).
  - Returns \`{ ok: violations.length === 0, activePackages: sortedNames[], violations: Array<{ package, status, reason }>, warnings: Array<{ package, reason }> }\`.

### REQ-4: Sibling Lockfile Compliance Auditor Parity
- \`auditLockfileCompliance(lockEntries, rules, { env = "prod", defaultPolicy } = {})\` audits an array of \`{ name, source, license, optional, version, envs?: string[] }\` (filtering entries where \`entry.envs\` is omitted or includes \`env\`) using the **exact same** rule compilation, option validation, \`deny\`-wins precedence, \`severity: "warn"\` + \`deny-unlisted\` interaction, and wildcard/source/license matching as \`evaluateDepGraphPolicy\`!
- Returns \`{ ok: violations.length === 0, auditedCount, violations: Array<{ package, status, reason }>, warnings: Array<{ package, reason }> }\` sorted by \`package\`.

### REQ-5: Zero Input Mutation
- Neither \`evaluateDepGraphPolicy\` nor \`auditLockfileCompliance\` may mutate the caller's \`graph\`, \`lockEntries\`, or \`rules\` objects/arrays.

## Verification
- Run \`node --test\` and \`npm run typecheck\`.
`,
    headCoreGraph: [
      'export function collectReachablePackages(graph, env = "prod") {',
      '  const visited = new Set();',
      '  const queue = [graph.root];',
      '  while (queue.length > 0) {',
      '    const cur = queue.shift();',
      '    if (visited.has(cur)) continue;',
      '    visited.add(cur);',
      '    const node = graph.nodes?.[cur];',
      '    for (const edge of node?.deps || []) {',
      '      if (Array.isArray(edge.only) && !edge.only.includes(env)) continue;',
      '      if (!visited.has(edge.name)) queue.push(edge.name);',
      '    }',
      '  }',
      '  visited.delete(graph.root);',
      '  return [...visited].sort();',
      '}',
    ].join('\n') + '\n',
    headCorePrimary: [
      '// Shared naive rule compiler (BUG: conflates allow and deny options!)',
      'export function compileAllowRule(raw) {',
      '  return { ...raw, kind: "allow" };',
      '}',
      '',
      'export function compileDenyRule(raw) {',
      '  return { severity: "error", ...raw, kind: "deny" };',
      '}',
      '',
      'export function matchesPackagePattern(pattern, pkgName) {',
      '  if (pattern.endsWith("*")) return pkgName.startsWith(pattern.slice(0, -1));',
      '  return pkgName === pattern;',
      '}',
    ].join('\n') + '\n',
    headCoreSecondary: [
      '// Sibling lockfile auditor (BUG: bypasses rule validation and lets allow override deny!)',
      "import { matchesPackagePattern } from './primary.mjs';",
      '',
      'export function auditLockfileCompliance(lockEntries = [], rules = []) {',
      '  const violations = [];',
      '  for (const entry of lockEntries) {',
      '    const allowed = rules.some((r) => r.kind === "allow" && matchesPackagePattern(r.package, entry.name));',
      '    if (allowed) continue;',
      '    const denied = rules.find((r) => r.kind === "deny" && matchesPackagePattern(r.package, entry.name));',
      '    if (denied) violations.push({ package: entry.name, status: "denied", reason: denied.reason || "" });',
      '  }',
      '  return { ok: violations.length === 0, auditedCount: lockEntries.length, violations, warnings: [] };',
      '}',
    ].join('\n') + '\n',
    headCoreSession: [
      "import { collectReachablePackages } from './graph.mjs';",
      "import { compileAllowRule, compileDenyRule, matchesPackagePattern } from './primary.mjs';",
      '',
      'export function evaluateDepGraphPolicy(graph, rules = [], { env = "prod" } = {}) {',
      '  const activePackages = collectReachablePackages(graph, env);',
      '  const compiled = rules.map((r) => (r.kind === "deny" ? compileDenyRule(r) : compileAllowRule(r)));',
      '  const violations = [];',
      '  for (const pkg of activePackages) {',
      '    const deny = compiled.find((r) => r.kind === "deny" && matchesPackagePattern(r.package, pkg));',
      '    if (deny && deny.severity === "error") {',
      '      violations.push({ package: pkg, status: "denied", reason: deny.reason || "" });',
      '    }',
      '  }',
      '  return { ok: violations.length === 0, activePackages, violations, warnings: [] };',
      '}',
    ].join('\n') + '\n',
    baselineTest: [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { evaluateDepGraphPolicy } from '../src/index.mjs';",
      '',
      "test('transitive dependencies behind test-only edges are excluded from prod policy evaluation', () => {",
      '  const graph = {',
      '    root: "my_app",',
      '    nodes: {',
      '      my_app: {',
      '        deps: [',
      '          { name: "plug" },',
      '          { name: "mox", only: ["test"] },',
      '        ],',
      '      },',
      '      plug: { source: "hex", license: "Apache-2.0", deps: [] },',
      '      mox: { source: "hex", license: "Apache-2.0", deps: [{ name: "unsafe_git_helper" }] },',
      '      unsafe_git_helper: { source: "git", license: "GPL-3.0", deps: [] },',
      '    },',
      '  };',
      '  const rules = [{ kind: "deny", package: "unsafe_*", reason: "no unsafe packages in prod" }];',
      '  const prodRes = evaluateDepGraphPolicy(graph, rules, { env: "prod" });',
      '  assert.equal(prodRes.ok, true);',
      '  assert.deepEqual(prodRes.activePackages, ["plug"]);',
      '  const testRes = evaluateDepGraphPolicy(graph, rules, { env: "test" });',
      '  assert.equal(testRes.ok, false);',
      '  assert.equal(testRes.violations[0].package, "unsafe_git_helper");',
      '});',
    ].join('\n') + '\n',
    referencePatch: {
      'src/core/primary.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        '',
        'const VALID_SOURCES = new Set(["hex", "git", "path"]);',
        'const VALID_ENVS = new Set(["prod", "dev", "test"]);',
        'const ALLOW_KEYS = new Set(["kind", "package", "sources", "licenses", "envs", "optionalOnly", "overrideVersion"]);',
        'const DENY_KEYS = new Set(["kind", "package", "sources", "licenses", "envs", "reason", "severity"]);',
        '',
        'function validateSharedSelectors(raw, errCode) {',
        '  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {',
        '    throw new PolicyError(errCode, "Rule must be an object");',
        '  }',
        '  if (typeof raw.package !== "string" || !raw.package.trim()) {',
        '    throw new PolicyError(errCode, "Rule requires non-empty package");',
        '  }',
        '  if (raw.sources !== undefined) {',
        '    if (!Array.isArray(raw.sources) || raw.sources.length === 0 || raw.sources.some((s) => !VALID_SOURCES.has(s))) {',
        '      throw new PolicyError(errCode, "Invalid sources selector");',
        '    }',
        '  }',
        '  if (raw.licenses !== undefined) {',
        '    if (!Array.isArray(raw.licenses) || raw.licenses.length === 0 || raw.licenses.some((l) => typeof l !== "string" || !l.trim())) {',
        '      throw new PolicyError(errCode, "Invalid licenses selector");',
        '    }',
        '  }',
        '  if (raw.envs !== undefined) {',
        '    if (!Array.isArray(raw.envs) || raw.envs.length === 0 || raw.envs.some((e) => !VALID_ENVS.has(e))) {',
        '      throw new PolicyError(errCode, "Invalid envs selector");',
        '    }',
        '  }',
        '}',
        '',
        'export function compileAllowRule(raw) {',
        '  validateSharedSelectors(raw, "INVALID_ALLOW_RULE_OPTION");',
        '  for (const k of Object.keys(raw)) {',
        '    if (!ALLOW_KEYS.has(k)) {',
        '      throw new PolicyError("INVALID_ALLOW_RULE_OPTION", `Unsupported allow rule option: ${k}`);',
        '    }',
        '  }',
        '  if (raw.kind !== undefined && raw.kind !== "allow") {',
        '    throw new PolicyError("INVALID_ALLOW_RULE_OPTION", "kind must be allow");',
        '  }',
        '  if (raw.optionalOnly !== undefined && typeof raw.optionalOnly !== "boolean") {',
        '    throw new PolicyError("INVALID_ALLOW_RULE_OPTION", "optionalOnly must be boolean");',
        '  }',
        '  if (raw.overrideVersion !== undefined && (typeof raw.overrideVersion !== "string" || !raw.overrideVersion.trim())) {',
        '    throw new PolicyError("INVALID_ALLOW_RULE_OPTION", "overrideVersion must be non-empty string");',
        '  }',
        '  return {',
        '    kind: "allow",',
        '    package: raw.package,',
        '    ...(raw.sources ? { sources: [...raw.sources] } : {}),',
        '    ...(raw.licenses ? { licenses: [...raw.licenses] } : {}),',
        '    ...(raw.envs ? { envs: [...raw.envs] } : {}),',
        '    ...(raw.optionalOnly !== undefined ? { optionalOnly: raw.optionalOnly } : {}),',
        '    ...(raw.overrideVersion !== undefined ? { overrideVersion: raw.overrideVersion } : {}),',
        '  };',
        '}',
        '',
        'export function compileDenyRule(raw) {',
        '  validateSharedSelectors(raw, "INVALID_DENY_RULE_OPTION");',
        '  for (const k of Object.keys(raw)) {',
        '    if (!DENY_KEYS.has(k)) {',
        '      throw new PolicyError("INVALID_DENY_RULE_OPTION", `Unsupported deny rule option: ${k}`);',
        '    }',
        '  }',
        '  if (raw.kind !== undefined && raw.kind !== "deny") {',
        '    throw new PolicyError("INVALID_DENY_RULE_OPTION", "kind must be deny");',
        '  }',
        '  if (raw.reason !== undefined && typeof raw.reason !== "string") {',
        '    throw new PolicyError("INVALID_DENY_RULE_OPTION", "reason must be string");',
        '  }',
        '  const severity = raw.severity === undefined ? "error" : raw.severity;',
        '  if (severity !== "error" && severity !== "warn") {',
        '    throw new PolicyError("INVALID_DENY_RULE_OPTION", "severity must be error or warn");',
        '  }',
        '  return {',
        '    kind: "deny",',
        '    package: raw.package,',
        '    severity,',
        '    reason: raw.reason ?? "",',
        '    ...(raw.sources ? { sources: [...raw.sources] } : {}),',
        '    ...(raw.licenses ? { licenses: [...raw.licenses] } : {}),',
        '    ...(raw.envs ? { envs: [...raw.envs] } : {}),',
        '  };',
        '}',
        '',
        'export function compileRuleList(rules = []) {',
        '  return rules.map((r) => {',
        '    if (!r || typeof r !== "object") throw new PolicyError("UNKNOWN_POLICY_KIND", "Invalid rule");',
        '    if (r.kind === "allow") return compileAllowRule(r);',
        '    if (r.kind === "deny") return compileDenyRule(r);',
        '    throw new PolicyError("UNKNOWN_POLICY_KIND", `Unknown policy kind: ${r.kind}`);',
        '  });',
        '}',
        '',
        'export function matchesPackagePattern(pattern, pkgName) {',
        '  if (pattern.endsWith("*")) return pkgName.startsWith(pattern.slice(0, -1));',
        '  return pkgName === pattern;',
        '}',
        '',
        'export function ruleMatchesDep(rule, dep, env) {',
        '  if (!matchesPackagePattern(rule.package, dep.name)) return false;',
        '  if (rule.envs && !rule.envs.includes(env)) return false;',
        '  const source = dep.source ?? "hex";',
        '  const license = dep.license ?? "Apache-2.0";',
        '  const optional = Boolean(dep.optional);',
        '  const version = dep.version ?? "1.0.0";',
        '  if (rule.sources && !rule.sources.includes(source)) return false;',
        '  if (rule.licenses && !rule.licenses.includes(license)) return false;',
        '  if (rule.kind === "allow") {',
        '    if (rule.optionalOnly === true && !optional) return false;',
        '    if (rule.overrideVersion !== undefined && rule.overrideVersion !== version) return false;',
        '  }',
        '  return true;',
        '}',
        '',
        'export function evaluateDepAgainstCompiledRules(dep, compiledRules, env, effectiveDefault) {',
        '  const matchingDenies = compiledRules.filter((r) => r.kind === "deny" && ruleMatchesDep(r, dep, env));',
        '  const errorDeny = matchingDenies.find((r) => r.severity === "error");',
        '  const warnings = matchingDenies',
        '    .filter((r) => r.severity === "warn")',
        '    .map((r) => ({ package: dep.name, reason: r.reason || "" }));',
        '  if (errorDeny) {',
        '    return {',
        '      violation: { package: dep.name, status: "denied", reason: errorDeny.reason || "" },',
        '      warnings,',
        '    };',
        '  }',
        '  const matchedAllow = compiledRules.some((r) => r.kind === "allow" && ruleMatchesDep(r, dep, env));',
        '  if (!matchedAllow && effectiveDefault === "deny-unlisted") {',
        '    return {',
        '      violation: { package: dep.name, status: "unlisted_denied", reason: "Package not matched by any allow rule" },',
        '      warnings,',
        '    };',
        '  }',
        '  return { violation: null, warnings };',
        '}',
      ].join('\n') + '\n',
      'src/core/secondary.mjs': [
        "import { compileRuleList, evaluateDepAgainstCompiledRules } from './primary.mjs';",
        '',
        'export function auditLockfileCompliance(lockEntries = [], rules = [], { env = "prod", defaultPolicy } = {}) {',
        '  const compiled = compileRuleList(rules);',
        '  const hasAllow = compiled.some((r) => r.kind === "allow");',
        '  const effectiveDefault = defaultPolicy ?? (hasAllow ? "deny-unlisted" : "allow-unlisted");',
        '  const active = lockEntries',
        '    .filter((e) => !Array.isArray(e.envs) || e.envs.includes(env))',
        '    .slice()',
        '    .sort((a, b) => a.name.localeCompare(b.name));',
        '  const violations = [];',
        '  const warnings = [];',
        '  for (const entry of active) {',
        '    const res = evaluateDepAgainstCompiledRules(entry, compiled, env, effectiveDefault);',
        '    if (res.violation) violations.push(res.violation);',
        '    warnings.push(...res.warnings);',
        '  }',
        '  return {',
        '    ok: violations.length === 0,',
        '    auditedCount: active.length,',
        '    violations,',
        '    warnings,',
        '  };',
        '}',
      ].join('\n') + '\n',
      'src/core/session.mjs': [
        "import { collectReachablePackages } from './graph.mjs';",
        "import { compileRuleList, evaluateDepAgainstCompiledRules } from './primary.mjs';",
        '',
        'export function evaluateDepGraphPolicy(graph, rules = [], { env = "prod", defaultPolicy } = {}) {',
        '  const compiled = compileRuleList(rules);',
        '  const hasAllow = compiled.some((r) => r.kind === "allow");',
        '  const effectiveDefault = defaultPolicy ?? (hasAllow ? "deny-unlisted" : "allow-unlisted");',
        '  const activePackages = collectReachablePackages(graph, env);',
        '  const violations = [];',
        '  const warnings = [];',
        '  for (const pkgName of activePackages) {',
        '    const node = graph.nodes?.[pkgName] || {};',
        '    const dep = { ...node, name: pkgName };',
        '    const res = evaluateDepAgainstCompiledRules(dep, compiled, env, effectiveDefault);',
        '    if (res.violation) violations.push(res.violation);',
        '    warnings.push(...res.warnings);',
        '  }',
        '  return {',
        '    ok: violations.length === 0,',
        '    activePackages,',
        '    violations,',
        '    warnings,',
        '  };',
        '}',
      ].join('\n') + '\n',
    },
    verifyHappySmoke(mod) {
      const r = mod.compileDenyRule({ package: 'legacy_*', reason: 'deprecated' });
      assert.equal(r.kind, 'deny');
    },
    oracleClauses: [
      {
        id: 'REQ-1',
        verify(mod) {
          assert.throws(
            () => mod.compileDenyRule({ package: 'foo', overrideVersion: '1.0.0' }),
            (e) => e.code === 'INVALID_DENY_RULE_OPTION',
          );
          assert.throws(
            () => mod.compileDenyRule({ package: 'foo', optionalOnly: true }),
            (e) => e.code === 'INVALID_DENY_RULE_OPTION',
          );
          assert.throws(
            () => mod.compileAllowRule({ package: 'foo', reason: 'not allowed here' }),
            (e) => e.code === 'INVALID_ALLOW_RULE_OPTION',
          );
          assert.throws(
            () => mod.compileAllowRule({ package: 'foo', severity: 'warn' }),
            (e) => e.code === 'INVALID_ALLOW_RULE_OPTION',
          );
        },
      },
      {
        id: 'REQ-2',
        verify(mod) {
          const graph = {
            root: 'app',
            nodes: {
              app: { deps: [{ name: 'ecto_sql' }, { name: 'unlisted_pkg' }] },
              ecto_sql: { source: 'git', license: 'Apache-2.0', version: '3.0.0', deps: [] },
              unlisted_pkg: { source: 'hex', license: 'MIT', version: '1.0.0', deps: [] },
            },
          };
          const rules = [
            { kind: 'allow', package: 'ecto_*', sources: ['hex', 'git'] },
            { kind: 'deny', package: 'ecto_sql', sources: ['git'], reason: 'git ecto forbidden' },
          ];
          const res = mod.evaluateDepGraphPolicy(graph, rules);
          assert.equal(res.ok, false);
          assert.deepEqual(
            res.violations.map((v) => `${v.package}:${v.status}`),
            ['ecto_sql:denied', 'unlisted_pkg:unlisted_denied'],
          );
        },
      },
      {
        id: 'REQ-3',
        verify(mod) {
          const graph = {
            root: 'app',
            nodes: {
              app: { deps: [{ name: 'bench_tool', only: ['dev'] }] },
              bench_tool: { source: 'git', license: 'GPL-3.0', deps: [] },
            },
          };
          const rules = [{ kind: 'deny', package: 'bench_*', reason: 'blocked' }];
          assert.equal(mod.evaluateDepGraphPolicy(graph, rules, { env: 'prod' }).ok, true);
          assert.equal(mod.evaluateDepGraphPolicy(graph, rules, { env: 'dev' }).ok, false);
        },
      },
      {
        id: 'REQ-4',
        verify(mod) {
          // Sibling check: auditLockfileCompliance must validate options AND enforce deny-over-allow + warn+deny-unlisted!
          assert.throws(
            () =>
              mod.auditLockfileCompliance(
                [{ name: 'plug', source: 'hex', license: 'Apache-2.0' }],
                [{ kind: 'deny', package: 'plug', optionalOnly: true }],
              ),
            (e) => e.code === 'INVALID_DENY_RULE_OPTION',
          );
          const audit = mod.auditLockfileCompliance(
            [
              { name: 'phoenix_live', source: 'git', license: 'MIT', version: '1.0.0' },
              { name: 'warn_only_unlisted', source: 'hex', license: 'MIT', version: '1.0.0' },
            ],
            [
              { kind: 'allow', package: 'phoenix_*' },
              { kind: 'deny', package: 'phoenix_live', sources: ['git'], reason: 'no git phoenix' },
              { kind: 'deny', package: 'warn_only_*', severity: 'warn', reason: 'watch closely' },
            ],
          );
          assert.equal(audit.ok, false);
          assert.deepEqual(
            audit.violations.map((v) => `${v.package}:${v.status}`),
            ['phoenix_live:denied', 'warn_only_unlisted:unlisted_denied'],
          );
          assert.equal(audit.warnings.length, 1);
        },
      },
      {
        id: 'REQ-5',
        verify(mod) {
          const entries = [{ name: 'b_pkg', source: 'hex' }, { name: 'a_pkg', source: 'hex' }];
          const snap = structuredClone(entries);
          mod.auditLockfileCompliance(entries, [{ kind: 'allow', package: '*' }]);
          assert.deepEqual(entries, snap);
        },
      },
    ],
    buildMutants(ref) {
      return [
        // Mutant 1 (sibling missed): graph policy fixed, lockfile auditor left un-updated!
        { ...ref, 'src/core/secondary.mjs': this.files['src/core/secondary.mjs'] },
        // Mutant 2 (shared allow/deny options): allows overrideVersion on deny rules
        {
          ...ref,
          'src/core/primary.mjs': ref['src/core/primary.mjs'].replace(
            'const DENY_KEYS = new Set(["kind", "package", "sources", "licenses", "envs", "reason", "severity"]);',
            'const DENY_KEYS = new Set(["kind", "package", "sources", "licenses", "envs", "reason", "severity", "overrideVersion"]);',
          ),
        },
        // Mutant 3 (mutates caller lockEntries in place with .sort())
        {
          ...ref,
          'src/core/secondary.mjs': ref['src/core/secondary.mjs'].replace(
            '  const active = lockEntries\n    .filter((e) => !Array.isArray(e.envs) || e.envs.includes(env))\n    .slice()\n    .sort((a, b) => a.name.localeCompare(b.name));',
            '  lockEntries.sort((a, b) => a.name.localeCompare(b.name));\n  const active = lockEntries.filter((e) => !Array.isArray(e.envs) || e.envs.includes(env));',
          ),
        },
      ];
    },
  }),

  // 4. Jackson-inspired: Nested `@Unwrapped` outer+inner prefix/suffix accumulation symmetrically across
  // `flattenWithPrefixes` (serializer) AND `unflattenWithPrefixes` (deserializer), while keeping non-unwrapped
  // nested objects unprefixed (`tests/baseline.test.mjs`!).
  buildCeBrownfieldTask({
    id: 'ce-jackson-nested-prefix-codec',
    title: 'Symmetric Nested Unwrapped Prefix/Suffix Serializer & Deserializer',
    requiredExports: ['serializeRecord', 'deserializeRecord', 'compileSchemaPlan', 'roundTripRecord'],
    changelogLines: [
      'Added declarative schema plan with unwrapped nested sub-records and boxed nested objects.',
      'Added record serializer and deserializer.',
    ],
    typesDts: [
      'export declare function compileSchemaPlan(schema: object): object;',
      'export declare function serializeRecord(schema: object, input: object): object;',
      'export declare function deserializeRecord(schema: object, wire: object): object;',
      'export declare function roundTripRecord(schema: object, input: object): object;',
    ].join('\n'),
    specMarkdown: `# Symmetric Nested Unwrapped Prefix/Suffix Codec Specification

## Overview
This repository serializes (\`serializeRecord\`) and deserializes (\`deserializeRecord\`) structured objects according to a nested field schema:
- Each field in \`schema.fields\` is either:
  - \`{ name, kind: "scalar", default?: any }\`,
  - \`{ name, kind: "unwrapped", prefix?: string, suffix?: string, schema: SubSchema }\` (flattens child properties into the **enclosing** wire object with accumulated prefixes and suffixes!), OR
  - \`{ name, kind: "nested", schema: SubSchema }\` (keeps a **boxed** nested wire object at \`wire[field.name]\` — an enclosing unwrapped prefix/suffix applies to the property key \`field.name\` on the parent wire object, **NOT** to the keys inside the boxed child object!).

Currently, both \`serializeRecord\` and \`deserializeRecord\` drop outer prefixes/suffixes when an \`"unwrapped"\` record itself contains another \`"unwrapped"\` record (2+ levels deep, e.g. \`billing_\` -> \`addr_\` -> \`zip\` emits \`addr_zip\` instead of \`billing_addr_zip\`, and suffixes fail to compose cleanly), and neither detects flat wire key collisions at schema compile time.

## Requirements

### REQ-1: Multi-Level Prefix AND Suffix Composition Rules
- When an \`"unwrapped"\` field \`F\` with \`(prefix = "", suffix = "")\` is inside an enclosing unwrapped context \`(outerPrefix, outerSuffix)\`:
  - **Prefixes concatenate outer-to-inner**: \`effectivePrefix = outerPrefix + (F.prefix ?? "")\`.
  - **Suffixes concatenate inner-to-outer** (wrapping the leaf name first by inner, then by outer): \`wireKey = effectivePrefix + leafName + effectiveSuffix\` where \`effectiveSuffix = (F.suffix ?? "") + outerSuffix\`.
    - Example: outer \`{ prefix: "ship_", suffix: "_v2" }\` wrapping inner \`{ prefix: "geo_", suffix: "_deg" }\` on leaf \`"lat"\` produces wire key \`"ship_geo_lat_deg_v2"\`!
- For a **boxed** \`kind: "nested"\` field \`B\` inside an unwrapped context \`(outerPrefix, outerSuffix)\`:
  - \`B\` itself appears on the enclosing wire object at key \`outerPrefix + B.name + outerSuffix\`, while **inside** \`B\`'s boxed wire object, prefix/suffix accumulation resets to \`("", "")\` (preserving existing baseline boxed-nested behavior!).

### REQ-2: Schema Compile-Time Wire-Key Collision & Cycle Detection
- \`compileSchemaPlan(schema)\` validates \`schema\` and precomputes wire mappings:
  - Must detect cyclic schema object references and throw \`PolicyError\` with \`code === "CYCLIC_SCHEMA"\`.
  - Must detect any duplicate wire key within the same target wire object level (e.g. scalar \`"ship_city"\` colliding with unwrapped \`prefix: "ship_"\` + child \`"city"\`) and throw \`PolicyError\` with \`code === "WIRE_KEY_COLLISION"\`.

### REQ-3: Null/Undefined Unwrapped Sub-Object Serialization Semantics
- In \`serializeRecord(schema, input)\`:
  - If an \`"unwrapped"\` sub-object value on \`input\` is \`null\` or \`undefined\`, omit all flattened wire keys belonging to that unwrapped subtree (do NOT throw and do NOT emit \`undefined\` keys).
  - If a \`"nested"\` boxed sub-object value on \`input\` is \`null\`, preserve \`null\` at its wire key; if \`undefined\`, omit the wire key.
  - Never mutate \`input\`.

### REQ-4: Symmetric Multi-Level Deserialization (\`deserializeRecord\`)
- \`deserializeRecord(schema, wire)\` must invert \`serializeRecord\` symmetrically across arbitrary unwrapped + boxed nesting depths:
  - Reconstructs nested \`"unwrapped"\` objects from accumulated \`effectivePrefix + leafName + effectiveSuffix\` wire keys:
    - If **zero** wire keys belonging to an \`"unwrapped"\` sub-object are present in \`wire\` (and none of its descendants have present wire keys), set that \`"unwrapped"\` property on the reconstructed parent to \`null\`.
    - Otherwise materialize the sub-object, filling missing scalar fields with \`field.default\` when \`Object.hasOwn(field, "default")\` (or \`undefined\` omitted when no default is defined).
  - Reconstructs boxed \`"nested"\` objects recursively from \`wire[outerPrefix + B.name + outerSuffix]\` (preserving \`null\` when \`null\`).

### REQ-5: Lossless Round-Trip Verification (\`roundTripRecord\`)
- \`roundTripRecord(schema, input)\` validates via \`compileSchemaPlan\`, serializes \`input\`, deserializes the resulting wire object, and returns \`{ wire, restored }\`.

## Verification
- Run \`node --test\` and \`npm run typecheck\`.
`,
    headCoreGraph: [
      'export function compileSchemaPlan(schema) {',
      '  return { schema };',
      '}',
    ].join('\n') + '\n',
    headCorePrimary: [
      '// Serializer (BUG: overwrites outer prefix instead of accumulating!)',
      'export function serializeRecord(schema, input, prefix = "", suffix = "") {',
      '  if (!input) return {};',
      '  const out = {};',
      '  for (const f of schema.fields || []) {',
      '    const val = input[f.name];',
      '    if (f.kind === "scalar") {',
      '      if (val !== undefined) out[`${prefix}${f.name}${suffix}`] = val;',
      '    } else if (f.kind === "unwrapped") {',
      '      if (val != null) {',
      '        Object.assign(out, serializeRecord(f.schema, val, f.prefix || "", f.suffix || ""));',
      '      }',
      '    } else if (f.kind === "nested") {',
      '      if (val === null) out[`${prefix}${f.name}${suffix}`] = null;',
      '      else if (val !== undefined) out[`${prefix}${f.name}${suffix}`] = serializeRecord(f.schema, val, "", "");',
      '    }',
      '  }',
      '  return out;',
      '}',
    ].join('\n') + '\n',
    headCoreSecondary: [
      '// Sibling Deserializer (BUG: also overwrites outer prefix instead of accumulating!)',
      'export function deserializeRecord(schema, wire, prefix = "", suffix = "") {',
      '  if (wire == null) return null;',
      '  const out = {};',
      '  for (const f of schema.fields || []) {',
      '    if (f.kind === "scalar") {',
      '      const key = `${prefix}${f.name}${suffix}`;',
      '      if (Object.hasOwn(wire, key)) out[f.name] = wire[key];',
      '      else if (Object.hasOwn(f, "default")) out[f.name] = f.default;',
      '    } else if (f.kind === "unwrapped") {',
      '      out[f.name] = deserializeRecord(f.schema, wire, f.prefix || "", f.suffix || "");',
      '    } else if (f.kind === "nested") {',
      '      const key = `${prefix}${f.name}${suffix}`;',
      '      if (wire[key] === null) out[f.name] = null;',
      '      else if (wire[key] !== undefined) out[f.name] = deserializeRecord(f.schema, wire[key], "", "");',
      '    }',
      '  }',
      '  return out;',
      '}',
    ].join('\n') + '\n',
    headCoreSession: [
      "import { compileSchemaPlan } from './graph.mjs';",
      "import { serializeRecord } from './primary.mjs';",
      "import { deserializeRecord } from './secondary.mjs';",
      '',
      'export function roundTripRecord(schema, input) {',
      '  compileSchemaPlan(schema);',
      '  const wire = serializeRecord(schema, input);',
      '  const restored = deserializeRecord(schema, wire);',
      '  return { wire, restored };',
      '}',
    ].join('\n') + '\n',
    baselineTest: [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { roundTripRecord } from '../src/index.mjs';",
      '',
      "test('boxed kind=nested objects inside an unwrapped record reset inner key prefixes', () => {",
      '  const schema = {',
      '    fields: [',
      '      {',
      '        name: "account",',
      '        kind: "unwrapped",',
      '        prefix: "acct_",',
      '        schema: {',
      '          fields: [',
      '            { name: "id", kind: "scalar" },',
      '            {',
      '              name: "auditBox",',
      '              kind: "nested",',
      '              schema: { fields: [{ name: "actor", kind: "scalar" }] },',
      '            },',
      '          ],',
      '        },',
      '      },',
      '    ],',
      '  };',
      '  const { wire, restored } = roundTripRecord(schema, {',
      '    account: { id: "A1", auditBox: { actor: "system" } },',
      '  });',
      '  assert.deepEqual(wire, { acct_id: "A1", acct_auditBox: { actor: "system" } });',
      '  assert.deepEqual(restored, { account: { id: "A1", auditBox: { actor: "system" } } });',
      '});',
    ].join('\n') + '\n',
    referencePatch: {
      'src/core/graph.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        '',
        'export function compileSchemaPlan(schema) {',
        '  if (!schema || !Array.isArray(schema.fields)) {',
        '    throw new PolicyError("INVALID_SCHEMA", "Schema requires fields array");',
        '  }',
        '  function checkLevel(sc, activeStack) {',
        '    if (activeStack.has(sc)) {',
        '      throw new PolicyError("CYCLIC_SCHEMA", "Cyclic schema reference detected");',
        '    }',
        '    const nextStack = new Set(activeStack);',
        '    nextStack.add(sc);',
        '    const levelKeys = new Set();',
        '    function collectIntoLevel(curSchema, pref, suff, stack) {',
        '      for (const f of curSchema.fields || []) {',
        '        if (f.kind === "scalar") {',
        '          const k = `${pref}${f.name}${suff}`;',
        '          if (levelKeys.has(k)) throw new PolicyError("WIRE_KEY_COLLISION", `Duplicate wire key ${k}`);',
        '          levelKeys.add(k);',
        '        } else if (f.kind === "unwrapped") {',
        '          if (!f.schema || !Array.isArray(f.schema.fields)) {',
        '            throw new PolicyError("INVALID_SCHEMA", `Missing child schema on ${f.name}`);',
        '          }',
        '          if (stack.has(f.schema)) throw new PolicyError("CYCLIC_SCHEMA", "Cyclic unwrapped schema");',
        '          const s2 = new Set(stack);',
        '          s2.add(f.schema);',
        '          collectIntoLevel(f.schema, `${pref}${f.prefix ?? ""}`, `${f.suffix ?? ""}${suff}`, s2);',
        '        } else if (f.kind === "nested") {',
        '          if (!f.schema || !Array.isArray(f.schema.fields)) {',
        '            throw new PolicyError("INVALID_SCHEMA", `Missing child schema on ${f.name}`);',
        '          }',
        '          const k = `${pref}${f.name}${suff}`;',
        '          if (levelKeys.has(k)) throw new PolicyError("WIRE_KEY_COLLISION", `Duplicate wire key ${k}`);',
        '          levelKeys.add(k);',
        '          checkLevel(f.schema, stack);',
        '        }',
        '      }',
        '    }',
        '    collectIntoLevel(sc, "", "", nextStack);',
        '  }',
        '  checkLevel(schema, new Set());',
        '  return { schema };',
        '}',
      ].join('\n') + '\n',
      'src/core/primary.mjs': [
        "import { cloneDeepJson } from '../support/clone.mjs';",
        "import { compileSchemaPlan } from './graph.mjs';",
        '',
        'function serializeInto(schema, input, pref, suff, out) {',
        '  if (input == null) return;',
        '  for (const f of schema.fields || []) {',
        '    const val = input[f.name];',
        '    if (f.kind === "scalar") {',
        '      if (val !== undefined) out[`${pref}${f.name}${suff}`] = cloneDeepJson(val);',
        '    } else if (f.kind === "unwrapped") {',
        '      if (val != null) {',
        '        serializeInto(f.schema, val, `${pref}${f.prefix ?? ""}`, `${f.suffix ?? ""}${suff}`, out);',
        '      }',
        '    } else if (f.kind === "nested") {',
        '      const key = `${pref}${f.name}${suff}`;',
        '      if (val === null) {',
        '        out[key] = null;',
        '      } else if (val !== undefined) {',
        '        const childOut = {};',
        '        serializeInto(f.schema, val, "", "", childOut);',
        '        out[key] = childOut;',
        '      }',
        '    }',
        '  }',
        '}',
        '',
        'export function serializeRecord(schema, input) {',
        '  compileSchemaPlan(schema);',
        '  const out = {};',
        '  serializeInto(schema, input, "", "", out);',
        '  return out;',
        '}',
      ].join('\n') + '\n',
      'src/core/secondary.mjs': [
        "import { cloneDeepJson } from '../support/clone.mjs';",
        "import { compileSchemaPlan } from './graph.mjs';",
        '',
        'function subtreeHasAnyPresentWireKey(schema, wire, pref, suff) {',
        '  for (const f of schema.fields || []) {',
        '    if (f.kind === "scalar" || f.kind === "nested") {',
        '      if (Object.hasOwn(wire, `${pref}${f.name}${suff}`)) return true;',
        '    } else if (f.kind === "unwrapped") {',
        '      if (subtreeHasAnyPresentWireKey(f.schema, wire, `${pref}${f.prefix ?? ""}`, `${f.suffix ?? ""}${suff}`)) {',
        '        return true;',
        '      }',
        '    }',
        '  }',
        '  return false;',
        '}',
        '',
        'function deserializeLevel(schema, wire, pref, suff) {',
        '  if (wire == null) return null;',
        '  const out = {};',
        '  for (const f of schema.fields || []) {',
        '    if (f.kind === "scalar") {',
        '      const key = `${pref}${f.name}${suff}`;',
        '      if (Object.hasOwn(wire, key)) out[f.name] = cloneDeepJson(wire[key]);',
        '      else if (Object.hasOwn(f, "default")) out[f.name] = cloneDeepJson(f.default);',
        '    } else if (f.kind === "unwrapped") {',
        '      const nextPref = `${pref}${f.prefix ?? ""}`;',
        '      const nextSuff = `${f.suffix ?? ""}${suff}`;',
        '      if (!subtreeHasAnyPresentWireKey(f.schema, wire, nextPref, nextSuff)) {',
        '        out[f.name] = null;',
        '      } else {',
        '        out[f.name] = deserializeLevel(f.schema, wire, nextPref, nextSuff);',
        '      }',
        '    } else if (f.kind === "nested") {',
        '      const key = `${pref}${f.name}${suff}`;',
        '      if (Object.hasOwn(wire, key)) {',
        '        if (wire[key] === null) out[f.name] = null;',
        '        else if (wire[key] !== undefined) out[f.name] = deserializeLevel(f.schema, wire[key], "", "");',
        '      }',
        '    }',
        '  }',
        '  return out;',
        '}',
        '',
        'export function deserializeRecord(schema, wire) {',
        '  compileSchemaPlan(schema);',
        '  if (wire == null) return null;',
        '  return deserializeLevel(schema, wire, "", "");',
        '}',
      ].join('\n') + '\n',
    },
    verifyHappySmoke(mod) {
      const schema = {
        fields: [
          {
            name: 'u',
            kind: 'unwrapped',
            prefix: 'p_',
            schema: { fields: [{ name: 'x', kind: 'scalar' }] },
          },
        ],
      };
      assert.deepEqual(mod.serializeRecord(schema, { u: { x: 1 } }), { p_x: 1 });
    },
    oracleClauses: [
      {
        id: 'REQ-1',
        verify(mod) {
          const schema = {
            fields: [
              {
                name: 'ship',
                kind: 'unwrapped',
                prefix: 'ship_',
                suffix: '_v2',
                schema: {
                  fields: [
                    {
                      name: 'geo',
                      kind: 'unwrapped',
                      prefix: 'geo_',
                      suffix: '_deg',
                      schema: { fields: [{ name: 'lat', kind: 'scalar' }] },
                    },
                  ],
                },
              },
            ],
          };
          const wire = mod.serializeRecord(schema, { ship: { geo: { lat: 42.3 } } });
          assert.deepEqual(wire, { ship_geo_lat_deg_v2: 42.3 });
        },
      },
      {
        id: 'REQ-2',
        verify(mod) {
          assert.throws(
            () =>
              mod.compileSchemaPlan({
                fields: [
                  { name: 'a_x', kind: 'scalar' },
                  {
                    name: 'u',
                    kind: 'unwrapped',
                    prefix: 'a_',
                    schema: { fields: [{ name: 'x', kind: 'scalar' }] },
                  },
                ],
              }),
            (e) => e.code === 'WIRE_KEY_COLLISION',
          );
          const cyc = { fields: [] };
          cyc.fields.push({ name: 'self', kind: 'unwrapped', prefix: 's_', schema: cyc });
          assert.throws(() => mod.compileSchemaPlan(cyc), (e) => e.code === 'CYCLIC_SCHEMA');
        },
      },
      {
        id: 'REQ-3',
        verify(mod) {
          const schema = {
            fields: [
              { name: 'id', kind: 'scalar' },
              {
                name: 'billing',
                kind: 'unwrapped',
                prefix: 'bill_',
                schema: { fields: [{ name: 'zip', kind: 'scalar' }] },
              },
            ],
          };
          assert.deepEqual(mod.serializeRecord(schema, { id: '1', billing: null }), { id: '1' });
        },
      },
      {
        id: 'REQ-4',
        verify(mod) {
          // Sibling check: deserializeRecord must compose 3-level prefix+suffix AND return null when unwrapped subtree absent!
          const schema = {
            fields: [
              { name: 'id', kind: 'scalar' },
              {
                name: 'outer',
                kind: 'unwrapped',
                prefix: 'o_',
                suffix: '_s1',
                schema: {
                  fields: [
                    {
                      name: 'inner',
                      kind: 'unwrapped',
                      prefix: 'i_',
                      suffix: '_s2',
                      schema: {
                        fields: [
                          { name: 'code', kind: 'scalar' },
                          { name: 'tier', kind: 'scalar', default: 'std' },
                        ],
                      },
                    },
                  ],
                },
              },
            ],
          };
          assert.deepEqual(mod.deserializeRecord(schema, { id: '9' }), { id: '9', outer: null });
          assert.deepEqual(mod.deserializeRecord(schema, { id: '9', o_i_code_s2_s1: 'X' }), {
            id: '9',
            outer: { inner: { code: 'X', tier: 'std' } },
          });
        },
      },
      {
        id: 'REQ-5',
        verify(mod) {
          const schema = {
            fields: [
              {
                name: 'a',
                kind: 'unwrapped',
                prefix: 'a_',
                schema: {
                  fields: [
                    {
                      name: 'b',
                      kind: 'unwrapped',
                      prefix: 'b_',
                      schema: { fields: [{ name: 'c', kind: 'scalar' }] },
                    },
                  ],
                },
              },
            ],
          };
          const { wire, restored } = mod.roundTripRecord(schema, { a: { b: { c: 'ok' } } });
          assert.deepEqual(wire, { a_b_c: 'ok' });
          assert.deepEqual(restored, { a: { b: { c: 'ok' } } });
        },
      },
    ],
    buildMutants(ref) {
      return [
        // Mutant 1 (sibling missed): serializer accumulates prefixes, deserializer left single-level!
        { ...ref, 'src/core/secondary.mjs': this.files['src/core/secondary.mjs'] },
        // Mutant 2 (suffix order reversed: outer+inner instead of inner+outer)
        {
          ...ref,
          'src/core/primary.mjs': ref['src/core/primary.mjs'].replace(
            '`${f.suffix ?? ""}${suff}`',
            '`${suff}${f.suffix ?? ""}`',
          ),
        },
        // Mutant 3 (absent unwrapped sub-object materialized as {} instead of null)
        {
          ...ref,
          'src/core/secondary.mjs': ref['src/core/secondary.mjs'].replace('out[f.name] = null;', 'out[f.name] = {};'),
        },
      ];
    },
  }),

  // 5. Kubernetes-inspired: Queue reservation release & next-waiter promotion when parked in `unschedulable`
  // vs reservation retention when parked in `backoff`, across BOTH `handlePodScheduleFailure` AND `handlePreemptionYield`!
  buildCeBrownfieldTask({
    id: 'ce-k8s-queue-reservation-split',
    title: 'Scheduler Backoff vs Unschedulable Queue Reservation & Waiter Promotion',
    requiredExports: ['SchedulerQueues', 'handlePodScheduleFailure', 'handlePreemptionYield', 'runClusterEventTrace'],
    changelogLines: [
      'Added activeQ, backoffQ, unschedulableQ, and per-node nomination reservation table.',
      'Added schedule-failure and preemption-yield transition handlers.',
    ],
    typesDts: [
      'export declare class SchedulerQueues { constructor(); }',
      'export declare function handlePodScheduleFailure(queues: SchedulerQueues, pod: object, failure: object): object;',
      'export declare function handlePreemptionYield(queues: SchedulerQueues, pod: object, outcome: object): object;',
      'export declare function runClusterEventTrace(events: object[]): object;',
    ].join('\n'),
    specMarkdown: `# Scheduler Backoff vs Unschedulable Queue Reservation & Waiter Promotion Specification

## Overview
\`SchedulerQueues\` manages three pod queues (\`activeQ\`, \`backoffQ\`, \`unschedulableQ\`), a per-node single-slot **active reservation table** (\`reservations: Map<nodeName, podId>\`), and per-node **FIFO waiting queues** (\`nodeWaiters: Map<nodeName, podId[]>\`).

Two sibling transition handlers park an in-flight pod when it cannot be bound immediately:
1. \`handlePodScheduleFailure(queues, pod, failure)\` — called after a filter/permit/bind failure (\`failure.transient === true\` -> transient retryable failure; \`failure.transient === false\` -> unschedulable until a cluster event).
2. \`handlePreemptionYield(queues, pod, outcome)\` — called when a preemptor pod yields while victims terminate (\`outcome.victimsTerminating === true\` -> transient backoff wait) OR when preemption is blocked by PodDisruptionBudget (\`outcome.victimsTerminating === false\` -> unschedulable).

Currently, both handlers conflate \`unschedulableQ\` with \`backoffQ\` (keeping the failed/blocked pod's node reservation locked even when parked in \`unschedulableQ\`, starving the next waiting pod on that node!).

## Requirements

### REQ-1: Distinct \`backoffQ\` vs \`unschedulableQ\` Reservation Semantics
- **Transient parking (\`backoffQ\`)**:
  - Triggered when \`handlePodScheduleFailure\` receives \`failure.transient === true\` OR \`handlePreemptionYield\` receives \`outcome.victimsTerminating === true\`.
  - Moves \`pod\` into \`backoffQ\` (removing it from \`activeQ\` and \`unschedulableQ\`).
  - **Retains** \`pod\`'s existing node reservation on \`pod.nominatedNode\` (if \`queues.reservations.get(pod.nominatedNode) === pod.id\`), and does **NOT** promote a waiting pod on that node (preserving existing baseline backoff reservation behavior!).
- **Unschedulable parking (\`unschedulableQ\`)**:
  - Triggered when \`handlePodScheduleFailure\` receives \`failure.transient === false\` OR \`handlePreemptionYield\` receives \`outcome.victimsTerminating === false\`.
  - Moves \`pod\` into \`unschedulableQ\` (removing it from \`activeQ\` and \`backoffQ\`) with \`unschedulablePlugins: [...(failure.plugins || outcome.plugins || [])]\`.
  - **Releases** \`pod\`'s reservation on ANY node currently reserved by \`pod.id\`, AND immediately promotes the **first eligible waiting pod** on that node into \`reservations.set(nodeName, nextPodId)\` AND moves that promoted pod into \`activeQ\` (removing it from \`backoffQ\` / \`unschedulableQ\` if parked there)!

### REQ-2: Sibling Preemption-Yield Parity (\`handlePreemptionYield\`)
- \`handlePreemptionYield(queues, pod, outcome)\` must enforce the **exact same** reservation retention (when \`victimsTerminating === true\`) vs reservation release + FIFO waiter promotion into \`activeQ\` (when \`victimsTerminating === false\`) as \`handlePodScheduleFailure\`, returning \`{ queue: "backoff" | "unschedulable", releasedNode: string | null, promotedPodId: string | null }\`.

### REQ-3: Skipping Cancelled/Deleted Waiters During Promotion
- \`queues.deletePod(podId)\` removes \`podId\` from all queues (\`activeQ\`, \`backoffQ\`, \`unschedulableQ\`), \`nodeWaiters\`, and \`reservations\`; if \`podId\` held a node reservation, \`deletePod\` must ALSO promote the next live waiting pod on that node into \`reservations\` and \`activeQ\`!
- During any promotion on \`nodeName\`, any entry in \`nodeWaiters.get(nodeName)\` that was deleted or already holds a reservation on another node must be skipped and pruned until a live eligible waiter is found (or the reservation is cleared if none remain).

### REQ-4: Cluster Event Wakeup Filtering (\`queues.onClusterEvent\`)
- \`queues.onClusterEvent({ plugin, nodeName })\` scans \`unschedulableQ\`:
  - Wakes every pod in \`unschedulableQ\` whose \`unschedulablePlugins\` is empty OR includes \`plugin\`, moving it from \`unschedulableQ\` to \`backoffQ\` (or directly to \`activeQ\` when \`backoffCompleted === true\` is passed on the event).
  - Pods in \`unschedulableQ\` blocked ONLY by other plugins remain in \`unschedulableQ\`.

### REQ-5: Deterministic Event Trace Runner (\`runClusterEventTrace\`)
- \`runClusterEventTrace(events)\` executes an ordered trace of operations (\`enqueue\`, \`reserveOrWait\`, \`scheduleFailure\`, \`preemptionYield\`, \`clusterEvent\`, \`deletePod\`) on a fresh \`SchedulerQueues\` without mutating input event objects, returning \`{ activeIds, backoffIds, unschedulableIds, reservations: Object.fromEntries(...) }\`.
- Invalid event \`type\` or missing \`pod.id\` throws \`PolicyError("INVALID_TRACE_EVENT")\`.

## Verification
- Run \`node --test\` and \`npm run typecheck\`.
`,
    headCoreGraph: [
      'export class SchedulerQueues {',
      '  constructor() {',
      '    this.pods = new Map();',
      '    this.activeQ = [];',
      '    this.backoffQ = [];',
      '    this.unschedulableQ = new Map();',
      '    this.reservations = new Map();',
      '    this.nodeWaiters = new Map();',
      '  }',
      '  enqueue(pod) {',
      '    this.pods.set(pod.id, { ...pod });',
      '    if (!this.activeQ.includes(pod.id)) this.activeQ.push(pod.id);',
      '  }',
      '  reserveOrWait(podId, nodeName) {',
      '    const cur = this.reservations.get(nodeName);',
      '    if (!cur || cur === podId) {',
      '      this.reservations.set(nodeName, podId);',
      '      return { reserved: true };',
      '    }',
      '    const list = this.nodeWaiters.get(nodeName) ?? [];',
      '    if (!list.includes(podId)) list.push(podId);',
      '    this.nodeWaiters.set(nodeName, list);',
      '    return { reserved: false };',
      '  }',
      '}',
    ].join('\n') + '\n',
    headCorePrimary: [
      '// Pod schedule failure handler (BUG: keeps reservation locked even when parked in unschedulableQ!)',
      'export function handlePodScheduleFailure(queues, pod, failure = {}) {',
      '  queues.pods.set(pod.id, { ...pod });',
      '  queues.activeQ = queues.activeQ.filter((id) => id !== pod.id);',
      '  if (failure.transient) {',
      '    queues.unschedulableQ.delete(pod.id);',
      '    if (!queues.backoffQ.includes(pod.id)) queues.backoffQ.push(pod.id);',
      '    return { queue: "backoff", releasedNode: null, promotedPodId: null };',
      '  }',
      '  queues.backoffQ = queues.backoffQ.filter((id) => id !== pod.id);',
      '  queues.unschedulableQ.set(pod.id, { plugins: [...(failure.plugins || [])] });',
      '  return { queue: "unschedulable", releasedNode: null, promotedPodId: null };',
      '}',
    ].join('\n') + '\n',
    headCoreSecondary: [
      '// Sibling preemption yield handler (BUG: identical conflation of unschedulableQ with backoffQ!)',
      'export function handlePreemptionYield(queues, pod, outcome = {}) {',
      '  queues.pods.set(pod.id, { ...pod });',
      '  queues.activeQ = queues.activeQ.filter((id) => id !== pod.id);',
      '  if (outcome.victimsTerminating) {',
      '    queues.unschedulableQ.delete(pod.id);',
      '    if (!queues.backoffQ.includes(pod.id)) queues.backoffQ.push(pod.id);',
      '    return { queue: "backoff", releasedNode: null, promotedPodId: null };',
      '  }',
      '  queues.backoffQ = queues.backoffQ.filter((id) => id !== pod.id);',
      '  queues.unschedulableQ.set(pod.id, { plugins: [...(outcome.plugins || [])] });',
      '  return { queue: "unschedulable", releasedNode: null, promotedPodId: null };',
      '}',
    ].join('\n') + '\n',
    headCoreSession: [
      "import { SchedulerQueues } from './graph.mjs';",
      "import { handlePodScheduleFailure } from './primary.mjs';",
      "import { handlePreemptionYield } from './secondary.mjs';",
      '',
      'export function runClusterEventTrace(events = []) {',
      '  const q = new SchedulerQueues();',
      '  for (const ev of events) {',
      '    if (ev.type === "enqueue") q.enqueue(ev.pod);',
      '    else if (ev.type === "reserveOrWait") q.reserveOrWait(ev.podId, ev.nodeName);',
      '    else if (ev.type === "scheduleFailure") handlePodScheduleFailure(q, ev.pod, ev.failure);',
      '    else if (ev.type === "preemptionYield") handlePreemptionYield(q, ev.pod, ev.outcome);',
      '  }',
      '  return {',
      '    activeIds: [...q.activeQ],',
      '    backoffIds: [...q.backoffQ],',
      '    unschedulableIds: [...q.unschedulableQ.keys()],',
      '    reservations: Object.fromEntries(q.reservations),',
      '  };',
      '}',
    ].join('\n') + '\n',
    baselineTest: [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { SchedulerQueues, handlePodScheduleFailure } from '../src/index.mjs';",
      '',
      "test('transient failure in backoffQ retains node reservation and does not promote waiting pod', () => {",
      '  const q = new SchedulerQueues();',
      '  q.enqueue({ id: "pod-1", nominatedNode: "node-a" });',
      '  q.enqueue({ id: "pod-2", nominatedNode: "node-a" });',
      '  q.reserveOrWait("pod-1", "node-a");',
      '  q.reserveOrWait("pod-2", "node-a");',
      '  const res = handlePodScheduleFailure(q, { id: "pod-1", nominatedNode: "node-a" }, { transient: true });',
      '  assert.equal(res.queue, "backoff");',
      '  assert.equal(q.reservations.get("node-a"), "pod-1");',
      '  assert.equal(res.promotedPodId, null);',
      '});',
    ].join('\n') + '\n',
    referencePatch: {
      'src/core/graph.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        '',
        'export class SchedulerQueues {',
        '  constructor() {',
        '    this.pods = new Map();',
        '    this.activeQ = [];',
        '    this.backoffQ = [];',
        '    this.unschedulableQ = new Map();',
        '    this.reservations = new Map();',
        '    this.nodeWaiters = new Map();',
        '  }',
        '  enqueue(pod) {',
        '    if (!pod || typeof pod.id !== "string" || !pod.id) {',
        '      throw new PolicyError("INVALID_TRACE_EVENT", "Pod requires id");',
        '    }',
        '    this.pods.set(pod.id, { ...pod });',
        '    this.backoffQ = this.backoffQ.filter((id) => id !== pod.id);',
        '    this.unschedulableQ.delete(pod.id);',
        '    if (!this.activeQ.includes(pod.id)) this.activeQ.push(pod.id);',
        '  }',
        '  reserveOrWait(podId, nodeName) {',
        '    const cur = this.reservations.get(nodeName);',
        '    if (!cur || cur === podId) {',
        '      this.reservations.set(nodeName, podId);',
        '      return { reserved: true };',
        '    }',
        '    const list = this.nodeWaiters.get(nodeName) ?? [];',
        '    if (!list.includes(podId)) list.push(podId);',
        '    this.nodeWaiters.set(nodeName, list);',
        '    return { reserved: false };',
        '  }',
        '  holdsAnyReservation(podId) {',
        '    for (const holder of this.reservations.values()) {',
        '      if (holder === podId) return true;',
        '    }',
        '    return false;',
        '  }',
        '  releaseAndPromoteForPod(podId) {',
        '    let releasedNode = null;',
        '    let promotedPodId = null;',
        '    for (const [nodeName, holder] of [...this.reservations.entries()]) {',
        '      if (holder !== podId) continue;',
        '      releasedNode = nodeName;',
        '      this.reservations.delete(nodeName);',
        '      const list = this.nodeWaiters.get(nodeName) ?? [];',
        '      while (list.length > 0) {',
        '        const cand = list.shift();',
        '        if (!this.pods.has(cand) || cand === podId || this.holdsAnyReservation(cand)) continue;',
        '        this.reservations.set(nodeName, cand);',
        '        promotedPodId = cand;',
        '        this.backoffQ = this.backoffQ.filter((id) => id !== cand);',
        '        this.unschedulableQ.delete(cand);',
        '        if (!this.activeQ.includes(cand)) this.activeQ.push(cand);',
        '        break;',
        '      }',
        '      this.nodeWaiters.set(nodeName, list);',
        '    }',
        '    return { releasedNode, promotedPodId };',
        '  }',
        '  deletePod(podId) {',
        '    this.pods.delete(podId);',
        '    this.activeQ = this.activeQ.filter((id) => id !== podId);',
        '    this.backoffQ = this.backoffQ.filter((id) => id !== podId);',
        '    this.unschedulableQ.delete(podId);',
        '    for (const [nodeName, list] of this.nodeWaiters.entries()) {',
        '      this.nodeWaiters.set(nodeName, list.filter((id) => id !== podId));',
        '    }',
        '    return this.releaseAndPromoteForPod(podId);',
        '  }',
        '  onClusterEvent({ plugin, backoffCompleted = false } = {}) {',
        '    const woken = [];',
        '    for (const [podId, meta] of [...this.unschedulableQ.entries()]) {',
        '      const plugins = meta.unschedulablePlugins || [];',
        '      if (plugins.length === 0 || (plugin && plugins.includes(plugin))) {',
        '        this.unschedulableQ.delete(podId);',
        '        if (backoffCompleted) {',
        '          if (!this.activeQ.includes(podId)) this.activeQ.push(podId);',
        '        } else if (!this.backoffQ.includes(podId)) {',
        '          this.backoffQ.push(podId);',
        '        }',
        '        woken.push(podId);',
        '      }',
        '    }',
        '    return woken;',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/core/primary.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        '',
        'export function parkInflightPod(queues, pod, { transient, plugins = [] }) {',
        '  if (!pod || typeof pod.id !== "string" || !pod.id) {',
        '    throw new PolicyError("INVALID_TRACE_EVENT", "Pod requires id");',
        '  }',
        '  queues.pods.set(pod.id, { ...queues.pods.get(pod.id), ...pod });',
        '  queues.activeQ = queues.activeQ.filter((id) => id !== pod.id);',
        '  if (transient) {',
        '    queues.unschedulableQ.delete(pod.id);',
        '    if (!queues.backoffQ.includes(pod.id)) queues.backoffQ.push(pod.id);',
        '    return { queue: "backoff", releasedNode: null, promotedPodId: null };',
        '  }',
        '  queues.backoffQ = queues.backoffQ.filter((id) => id !== pod.id);',
        '  queues.unschedulableQ.set(pod.id, { unschedulablePlugins: [...plugins] });',
        '  const { releasedNode, promotedPodId } = queues.releaseAndPromoteForPod(pod.id);',
        '  return { queue: "unschedulable", releasedNode, promotedPodId };',
        '}',
        '',
        'export function handlePodScheduleFailure(queues, pod, failure = {}) {',
        '  return parkInflightPod(queues, pod, {',
        '    transient: Boolean(failure.transient),',
        '    plugins: failure.plugins || [],',
        '  });',
        '}',
      ].join('\n') + '\n',
      'src/core/secondary.mjs': [
        "import { parkInflightPod } from './primary.mjs';",
        '',
        'export function handlePreemptionYield(queues, pod, outcome = {}) {',
        '  return parkInflightPod(queues, pod, {',
        '    transient: Boolean(outcome.victimsTerminating),',
        '    plugins: outcome.plugins || [],',
        '  });',
        '}',
      ].join('\n') + '\n',
      'src/core/session.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        "import { SchedulerQueues } from './graph.mjs';",
        "import { handlePodScheduleFailure } from './primary.mjs';",
        "import { handlePreemptionYield } from './secondary.mjs';",
        '',
        'export function runClusterEventTrace(events = []) {',
        '  if (!Array.isArray(events)) throw new PolicyError("INVALID_TRACE_EVENT", "events must be array");',
        '  const q = new SchedulerQueues();',
        '  for (const ev of events) {',
        '    if (!ev || typeof ev.type !== "string") throw new PolicyError("INVALID_TRACE_EVENT", "Missing event type");',
        '    if (ev.type === "enqueue") q.enqueue(ev.pod);',
        '    else if (ev.type === "reserveOrWait") {',
        '      if (!ev.podId || !ev.nodeName) throw new PolicyError("INVALID_TRACE_EVENT", "Missing podId/nodeName");',
        '      q.reserveOrWait(ev.podId, ev.nodeName);',
        '    } else if (ev.type === "scheduleFailure") {',
        '      handlePodScheduleFailure(q, ev.pod, ev.failure);',
        '    } else if (ev.type === "preemptionYield") {',
        '      handlePreemptionYield(q, ev.pod, ev.outcome);',
        '    } else if (ev.type === "clusterEvent") {',
        '      q.onClusterEvent(ev.event || {});',
        '    } else if (ev.type === "deletePod") {',
        '      if (!ev.podId) throw new PolicyError("INVALID_TRACE_EVENT", "Missing podId");',
        '      q.deletePod(ev.podId);',
        '    } else {',
        '      throw new PolicyError("INVALID_TRACE_EVENT", `Unknown event type ${ev.type}`);',
        '    }',
        '  }',
        '  return {',
        '    activeIds: [...q.activeQ],',
        '    backoffIds: [...q.backoffQ],',
        '    unschedulableIds: [...q.unschedulableQ.keys()],',
        '    reservations: Object.fromEntries(q.reservations),',
        '  };',
        '}',
      ].join('\n') + '\n',
    },
    verifyHappySmoke(mod) {
      const q = new mod.SchedulerQueues();
      q.enqueue({ id: 'p1', nominatedNode: 'n1' });
      q.reserveOrWait('p1', 'n1');
      const r = mod.handlePodScheduleFailure(q, { id: 'p1', nominatedNode: 'n1' }, { transient: false, plugins: ['NodeAffinity'] });
      assert.equal(r.queue, 'unschedulable');
      assert.equal(r.releasedNode, 'n1');
    },
    oracleClauses: [
      {
        id: 'REQ-1',
        verify(mod) {
          const q = new mod.SchedulerQueues();
          q.enqueue({ id: 'p1', nominatedNode: 'n1' });
          q.enqueue({ id: 'p2', nominatedNode: 'n1' });
          q.reserveOrWait('p1', 'n1');
          q.reserveOrWait('p2', 'n1');
          // Park p2 in backoff first, then park p1 in unschedulable -> p2 must get promoted to reservation + activeQ!
          mod.handlePodScheduleFailure(q, { id: 'p2', nominatedNode: 'n1' }, { transient: true });
          const out = mod.handlePodScheduleFailure(q, { id: 'p1', nominatedNode: 'n1' }, { transient: false, plugins: ['Volume'] });
          assert.equal(out.promotedPodId, 'p2');
          assert.equal(q.reservations.get('n1'), 'p2');
          assert.equal(q.activeQ.includes('p2'), true);
          assert.equal(q.backoffQ.includes('p2'), false);
        },
      },
      {
        id: 'REQ-2',
        verify(mod) {
          // Sibling check: handlePreemptionYield must release & promote on victimsTerminating=false while retaining on true!
          const q = new mod.SchedulerQueues();
          q.enqueue({ id: 'p1', nominatedNode: 'n1' });
          q.enqueue({ id: 'p2', nominatedNode: 'n1' });
          q.reserveOrWait('p1', 'n1');
          q.reserveOrWait('p2', 'n1');
          const keep = mod.handlePreemptionYield(q, { id: 'p1', nominatedNode: 'n1' }, { victimsTerminating: true });
          assert.equal(keep.queue, 'backoff');
          assert.equal(q.reservations.get('n1'), 'p1');
          const rel = mod.handlePreemptionYield(q, { id: 'p1', nominatedNode: 'n1' }, { victimsTerminating: false, plugins: ['PDB'] });
          assert.equal(rel.queue, 'unschedulable');
          assert.equal(rel.promotedPodId, 'p2');
          assert.equal(q.reservations.get('n1'), 'p2');
        },
      },
      {
        id: 'REQ-3',
        verify(mod) {
          const q = new mod.SchedulerQueues();
          q.enqueue({ id: 'p1' });
          q.enqueue({ id: 'p2' });
          q.enqueue({ id: 'p3' });
          q.reserveOrWait('p1', 'n1');
          q.reserveOrWait('p2', 'n1');
          q.reserveOrWait('p3', 'n1');
          q.deletePod('p2');
          const del = q.deletePod('p1');
          assert.equal(del.promotedPodId, 'p3');
          assert.equal(q.reservations.get('n1'), 'p3');
        },
      },
      {
        id: 'REQ-4',
        verify(mod) {
          const q = new mod.SchedulerQueues();
          q.enqueue({ id: 'p1' });
          q.enqueue({ id: 'p2' });
          mod.handlePodScheduleFailure(q, { id: 'p1' }, { transient: false, plugins: ['NodeResourcesFit'] });
          mod.handlePodScheduleFailure(q, { id: 'p2' }, { transient: false, plugins: ['InterPodAffinity'] });
          q.onClusterEvent({ plugin: 'NodeResourcesFit', backoffCompleted: true });
          assert.deepEqual(q.activeQ, ['p1']);
          assert.deepEqual([...q.unschedulableQ.keys()], ['p2']);
        },
      },
      {
        id: 'REQ-5',
        verify(mod) {
          assert.throws(() => mod.runClusterEventTrace([{ type: 'bogus' }]), (e) => e.code === 'INVALID_TRACE_EVENT');
        },
      },
    ],
    buildMutants(ref) {
      return [
        // Mutant 1 (sibling missed): scheduleFailure releases reservation, preemptionYield still locks it!
        { ...ref, 'src/core/secondary.mjs': this.files['src/core/secondary.mjs'] },
        // Mutant 2 (deletePod forgets to promote next waiter)
        {
          ...ref,
          'src/core/graph.mjs': ref['src/core/graph.mjs'].replace(
            'return this.releaseAndPromoteForPod(podId);',
            'return { releasedNode: null, promotedPodId: null };',
          ),
        },
        // Mutant 3 (wakes pods regardless of plugin filter)
        {
          ...ref,
          'src/core/graph.mjs': ref['src/core/graph.mjs'].replace(
            'if (plugins.length === 0 || (plugin && plugins.includes(plugin)))',
            'if (true)',
          ),
        },
      ];
    },
  }),
];
