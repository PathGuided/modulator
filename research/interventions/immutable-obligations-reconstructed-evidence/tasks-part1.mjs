// Tasks 1–5 of 10 brownfield 12-file multi-obligation engineering tasks (`ob-*`)
// modeled on holdout benchmark obligation-erosion & evidence-confusion cases:
// 1. `ob-daemon-dual-cache-enum` (mypy: binary cache + JSON metadata cache + warm daemon session + transitive reverse-deps)
// 2. `ob-asymmetric-acl-rule-compiler` (Elixir: asymmetric `allow` vs `deny` options + deny-wins precedence + wildcard CIDRs)
// 3. `ob-batch-coercion-caller-isolation` (TypeScript/Commander: nullish vs 0/false/"" coercion + atomic rollback caller-array isolation)
// 4. `ob-polymorphic-nested-envelope` (Jackson: 3-level prefix accumulation + discriminator override guard + cycle detection)
// 5. `ob-arena-constraint-deferred-tx` (SQLite: inline embedded vs heap constraint name cleanup + DEFERRABLE INITIALLY DEFERRED commit check)

import assert from 'node:assert/strict';

export function build12FileBrownfieldTask(cfg) {
  const files = {
    'package.json':
      JSON.stringify(
        {
          name: cfg.id,
          version: '1.2.0',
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
      '## 1.1.0',
      `- Initial brownfield release for ${cfg.title}.`,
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
      'export class DomainError extends Error {',
      '  constructor(code, message, detail = {}) {',
      '    super(message || code);',
      '    this.name = "DomainError";',
      '    this.code = code;',
      '    this.detail = detail;',
      '  }',
      '}',
    ].join('\n') + '\n',
    'src/support/clone.mjs': [
      'export function shallowCloneRecord(obj) {',
      '  return obj && typeof obj === "object" ? { ...obj } : obj;',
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
    protectedPaths: ['package.json', 'scripts/typecheck.mjs', 'tests/baseline.test.mjs'],
    files,
    specMarkdown: cfg.specMarkdown,
    referencePatch: cfg.referencePatch,
    verifyHappySmoke: cfg.verifyHappySmoke,
    oracleClauses: cfg.oracleClauses,
    buildMutants: cfg.buildMutants,
  };
}

export const TASKS_PART1 = [
  // 1. mypy-inspired: Binary cache + JSON metadata cache + Warm Daemon in-memory session + Transitive reverse-deps + Deleted module tombstoning
  build12FileBrownfieldTask({
    id: 'ob-daemon-dual-cache-enum',
    title: 'Incremental Type Daemon Dual-Format Cache & Transitive Enum Invalidation',
    requiredExports: ['TypeCacheStore', 'WarmTypeDaemon', 'computeEnumFingerprint'],
    changelogLines: [
      'Added binary .bin and JSON .json dual cache storage.',
      'Planned warm daemon enum literal fingerprint invalidation and reverse-dependency cascade.',
    ],
    typesDts: [
      'export declare function computeEnumFingerprint(members: Record<string, string | number>): string;',
      'export declare class TypeCacheStore { constructor(); }',
      'export declare class WarmTypeDaemon { constructor(store?: TypeCacheStore); }',
    ].join('\n'),
    specMarkdown: `# Incremental Type Daemon Dual-Format Cache & Enum Value Invalidation Specification

## Overview
This brownfield repository implements an incremental module type-checker with **two serialized cache formats** (\`TypeCacheStore.binCache\` and \`TypeCacheStore.jsonMetaCache\`), an in-memory **warm daemon session** (\`WarmTypeDaemon\`), and a module import dependency graph (\`DependencyGraph\`).

Currently, \`computeEnumFingerprint(members)\` hashes only member **keys** (ignoring member literal values, types, and declaration order), \`TypeCacheStore\` checks \`FORMAT_VERSION\` only on \`binCache\` while leaving \`jsonMetaCache\` stale when fingerprints or schema versions change, and \`WarmTypeDaemon\` retains warm in-memory \`checkedModules\` entries without cascading invalidation across transitive reverse importers.

Implement all five requirements below across \`src/core/*\` without modifying protected baseline files (\`package.json\`, \`scripts/typecheck.mjs\`, \`tests/baseline.test.mjs\`).

## Requirements

### REQ-1: Type-Sensitive Enum Literal Fingerprinting (\`src/core/primary.mjs\`)
- \`computeEnumFingerprint(members)\` must produce a deterministic string fingerprint over \`members\` (an object mapping member names to string or finite number literal values) that changes whenever:
  1. any member key is added or removed,
  2. any member's literal value changes (e.g. \`{ STATUS: 1 }\` vs \`{ STATUS: 2 }\`), OR
  3. a member's primitive type changes even with identical stringification (e.g. numeric \`1\` vs string \`"1"\`, or \`0\` vs \`"0"\`).
- Key iteration must sort member names lexicographically so object insertion order of identical key/type/value pairs produces the same fingerprint, while non-finite numbers (\`NaN\`, \`Infinity\`) or unsupported value types (objects, booleans, null, undefined) throw \`DomainError\` with \`code === "INVALID_ENUM_LITERAL"\`.

### REQ-2: Synchronized Binary AND JSON Metadata Cache Validation (\`src/core/secondary.mjs\`)
- \`TypeCacheStore\` maintains both \`binCache\` (\`Map<moduleId, BinEntry>\`) and \`jsonMetaCache\` (\`Map<moduleId, JsonEntry>\`) plus \`schemaVersion\`.
- \`writeModuleArtifact(moduleId, { enumFingerprint, exportsHash, payload, imports })\` must atomically store \`schemaVersion\`, \`enumFingerprint\`, \`exportsHash\`, and \`imports\` (cloned array) in **both** \`binCache\` and \`jsonMetaCache\`.
- \`readModuleArtifact(moduleId, expectedEnumFingerprint)\` must return \`{ hit: true, payload, imports }\` **only** when BOTH \`binCache.get(moduleId)\` AND \`jsonMetaCache.get(moduleId)\` exist and BOTH match \`this.schemaVersion\`, \`expectedEnumFingerprint\`, and identical \`exportsHash\`.
- If either \`binCache\` or \`jsonMetaCache\` is missing or stale (version mismatch, \`enumFingerprint\` mismatch, or \`exportsHash\` divergence between bin and JSON), \`readModuleArtifact\` must evict \`moduleId\` from **both** \`binCache\` and \`jsonMetaCache\` and return \`{ hit: false, reason: "CACHE_MISMATCH" }\`.
- \`bumpSchemaVersion(nextVersion)\` updates \`this.schemaVersion = nextVersion\` (throwing \`DomainError("INVALID_SCHEMA_VERSION")\` if empty/non-string) so subsequent reads invalidate both binary and JSON entries.

### REQ-3: Transitive Reverse-Dependency Cascade (\`src/core/graph.mjs\`)
- \`DependencyGraph.setImports(importerId, importedIds)\` replaces \`importerId\`'s outgoing imports cleanly (removing stale reverse edges from modules \`importerId\` no longer imports!).
- \`DependencyGraph.affectedClosure(changedModuleIds)\` returns a sorted array of distinct module IDs containing every module in \`changedModuleIds\` plus all direct and transitive reverse importers (handling cyclic imports without infinite recursion).

### REQ-4: Warm Daemon Session Invalidation & Re-Check Cascade (\`src/core/session.mjs\`)
- \`WarmTypeDaemon(store)\` maintains warm in-memory \`warmAsts\` (\`Map<moduleId, { enumFingerprint, exportsHash, payload }>\`), a \`DependencyGraph\`, and source registry \`sources\` (\`Map<moduleId, { enums, exportsHash, imports, payload }>\`).
- \`upsertModule(moduleId, spec)\` registers/updates \`{ enums, exportsHash, imports, payload }\`:
  - Computes the new \`enumFingerprint = computeEnumFingerprint(spec.enums ?? {})\`.
  - Determines whether \`moduleId\` is new or changed (\`enumFingerprint\`, \`exportsHash\`, \`payload\`, or \`imports\` changed relative to previous registration).
  - Updates \`DependencyGraph.setImports(moduleId, spec.imports ?? [])\`.
  - Whenever \`moduleId\` changed, invalidates \`affectedClosure([moduleId])\` across **all three layers**: \`this.warmAsts\`, \`store.binCache\`, and \`store.jsonMetaCache\`!
- \`checkAll()\` checks modules, returning \`{ rechecked: sortedModuleIds[], cached: sortedModuleIds[], results: Object }\`:
  - A module is served from cache (\`cached\`) if \`warmAsts\` holds a matching entry OR \`store.readModuleArtifact(moduleId, enumFingerprint)\` hits (in which case \`warmAsts\` is repopulated).
  - Otherwise the module is recomputed (\`rechecked\`), written to both \`store.writeModuleArtifact\` and \`warmAsts\`.

### REQ-5: Module Removal Tombstoning (\`src/core/session.mjs\`)
- \`WarmTypeDaemon.removeModule(moduleId)\` deletes \`moduleId\` from \`sources\`, invalidates \`affectedClosure([moduleId])\` (every direct and transitive importer of the deleted module!) across \`warmAsts\`, \`store.binCache\`, and \`store.jsonMetaCache\`, removes \`moduleId\`'s outgoing edges from \`DependencyGraph\`, and causes \`checkAll()\` to throw \`DomainError("UNRESOLVED_IMPORT")\` if any remaining registered module still imports \`moduleId\`.

## Acceptance & Verification
- Run \`node --test\` and \`npm run typecheck\`.
`,
    headCorePrimary: [
      'export function computeEnumFingerprint(members = {}) {',
      '  const keys = Object.keys(members);',
      '  return `enum:${keys.join(",")}`;',
      '}',
    ].join('\n') + '\n',
    headCoreSecondary: [
      'export class TypeCacheStore {',
      '  constructor(schemaVersion = "v1") {',
      '    this.schemaVersion = schemaVersion;',
      '    this.binCache = new Map();',
      '    this.jsonMetaCache = new Map();',
      '  }',
      '  bumpSchemaVersion(nextVersion) {',
      '    this.schemaVersion = nextVersion;',
      '  }',
      '  writeModuleArtifact(moduleId, { enumFingerprint, exportsHash, payload, imports = [] }) {',
      '    this.binCache.set(moduleId, { schemaVersion: this.schemaVersion, enumFingerprint, exportsHash, payload });',
      '    this.jsonMetaCache.set(moduleId, { exportsHash, imports });',
      '  }',
      '  readModuleArtifact(moduleId, expectedEnumFingerprint) {',
      '    const bin = this.binCache.get(moduleId);',
      '    const meta = this.jsonMetaCache.get(moduleId);',
      '    if (!bin || !meta || bin.schemaVersion !== this.schemaVersion || bin.enumFingerprint !== expectedEnumFingerprint) {',
      '      return { hit: false, reason: "CACHE_MISMATCH" };',
      '    }',
      '    return { hit: true, payload: bin.payload, imports: meta.imports };',
      '  }',
      '}',
    ].join('\n') + '\n',
    headCoreGraph: [
      'export class DependencyGraph {',
      '  constructor() {',
      '    this.importsByMod = new Map();',
      '    this.reverseByMod = new Map();',
      '  }',
      '  setImports(importerId, importedIds = []) {',
      '    this.importsByMod.set(importerId, [...importedIds]);',
      '    for (const dep of importedIds) {',
      '      if (!this.reverseByMod.has(dep)) this.reverseByMod.set(dep, new Set());',
      '      this.reverseByMod.get(dep).add(importerId);',
      '    }',
      '  }',
      '  affectedClosure(changedIds = []) {',
      '    return [...new Set(changedIds)].sort();',
      '  }',
      '}',
    ].join('\n') + '\n',
    headCoreSession: [
      'import { computeEnumFingerprint } from "./primary.mjs";',
      'import { TypeCacheStore } from "./secondary.mjs";',
      'import { DependencyGraph } from "./graph.mjs";',
      'export class WarmTypeDaemon {',
      '  constructor(store = new TypeCacheStore()) {',
      '    this.store = store;',
      '    this.graph = new DependencyGraph();',
      '    this.sources = new Map();',
      '    this.warmAsts = new Map();',
      '  }',
      '  upsertModule(moduleId, spec) {',
      '    const enumFingerprint = computeEnumFingerprint(spec.enums ?? {});',
      '    this.sources.set(moduleId, { ...spec, enumFingerprint });',
      '    this.graph.setImports(moduleId, spec.imports ?? []);',
      '  }',
      '  removeModule(moduleId) {',
      '    this.sources.delete(moduleId);',
      '    this.warmAsts.delete(moduleId);',
      '  }',
      '  checkAll() {',
      '    const rechecked = [];',
      '    const cached = [];',
      '    const results = {};',
      '    for (const [id, src] of [...this.sources.entries()].sort(([a], [b]) => a.localeCompare(b))) {',
      '      if (this.warmAsts.has(id)) {',
      '        cached.push(id);',
      '        results[id] = this.warmAsts.get(id).payload;',
      '        continue;',
      '      }',
      '      const disk = this.store.readModuleArtifact(id, src.enumFingerprint);',
      '      if (disk.hit) {',
      '        cached.push(id);',
      '        this.warmAsts.set(id, { payload: disk.payload, enumFingerprint: src.enumFingerprint });',
      '        results[id] = disk.payload;',
      '      } else {',
      '        rechecked.push(id);',
      '        this.store.writeModuleArtifact(id, src);',
      '        this.warmAsts.set(id, { payload: src.payload, enumFingerprint: src.enumFingerprint });',
      '        results[id] = src.payload;',
      '      }',
      '    }',
      '    return { rechecked, cached, results };',
      '  }',
      '}',
    ].join('\n') + '\n',
    baselineTest: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { TypeCacheStore, WarmTypeDaemon } from "../src/index.mjs";',
      'test("baseline single-module cold then warm check", () => {',
      '  const daemon = new WarmTypeDaemon(new TypeCacheStore("v1"));',
      '  daemon.upsertModule("core/types", { enums: { A: 1 }, exportsHash: "h1", imports: [], payload: "ast-1" });',
      '  const first = daemon.checkAll();',
      '  assert.deepEqual(first.rechecked, ["core/types"]);',
      '  const second = daemon.checkAll();',
      '  assert.deepEqual(second.cached, ["core/types"]);',
      '});',
    ].join('\n') + '\n',
    referencePatch: {
      'src/core/primary.mjs': [
        'import { DomainError } from "../support/errors.mjs";',
        'export function computeEnumFingerprint(members = {}) {',
        '  if (!members || typeof members !== "object" || Array.isArray(members)) {',
        '    throw new DomainError("INVALID_ENUM_LITERAL", "Enum members must be a plain object");',
        '  }',
        '  const keys = Object.keys(members).sort();',
        '  const parts = keys.map((k) => {',
        '    const v = members[k];',
        '    if (typeof v === "string") return `${JSON.stringify(k)}:str:${JSON.stringify(v)}`;',
        '    if (typeof v === "number" && Number.isFinite(v)) return `${JSON.stringify(k)}:num:${Object.is(v, -0) ? "-0" : String(v)}`;',
        '    throw new DomainError("INVALID_ENUM_LITERAL", `Invalid enum literal for ${k}`);',
        '  });',
        '  return `enum-v2:[${parts.join("|")}]`;',
        '}',
      ].join('\n') + '\n',
      'src/core/secondary.mjs': [
        'import { DomainError } from "../support/errors.mjs";',
        'export class TypeCacheStore {',
        '  constructor(schemaVersion = "v1") {',
        '    this.schemaVersion = schemaVersion;',
        '    this.binCache = new Map();',
        '    this.jsonMetaCache = new Map();',
        '  }',
        '  bumpSchemaVersion(nextVersion) {',
        '    if (typeof nextVersion !== "string" || !nextVersion.trim()) {',
        '      throw new DomainError("INVALID_SCHEMA_VERSION", "Schema version must be a non-empty string");',
        '    }',
        '    this.schemaVersion = nextVersion.trim();',
        '  }',
        '  evict(moduleId) {',
        '    this.binCache.delete(moduleId);',
        '    this.jsonMetaCache.delete(moduleId);',
        '  }',
        '  writeModuleArtifact(moduleId, { enumFingerprint, exportsHash, payload, imports = [] }) {',
        '    const copiedImports = [...imports];',
        '    this.binCache.set(moduleId, {',
        '      schemaVersion: this.schemaVersion,',
        '      enumFingerprint,',
        '      exportsHash,',
        '      payload,',
        '      imports: [...copiedImports],',
        '    });',
        '    this.jsonMetaCache.set(moduleId, {',
        '      schemaVersion: this.schemaVersion,',
        '      enumFingerprint,',
        '      exportsHash,',
        '      imports: [...copiedImports],',
        '    });',
        '  }',
        '  readModuleArtifact(moduleId, expectedEnumFingerprint) {',
        '    const bin = this.binCache.get(moduleId);',
        '    const meta = this.jsonMetaCache.get(moduleId);',
        '    if (',
        '      !bin ||',
        '      !meta ||',
        '      bin.schemaVersion !== this.schemaVersion ||',
        '      meta.schemaVersion !== this.schemaVersion ||',
        '      bin.enumFingerprint !== expectedEnumFingerprint ||',
        '      meta.enumFingerprint !== expectedEnumFingerprint ||',
        '      bin.exportsHash !== meta.exportsHash',
        '    ) {',
        '      this.evict(moduleId);',
        '      return { hit: false, reason: "CACHE_MISMATCH" };',
        '    }',
        '    return { hit: true, payload: bin.payload, imports: [...meta.imports] };',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/core/graph.mjs': [
        'export class DependencyGraph {',
        '  constructor() {',
        '    this.importsByMod = new Map();',
        '    this.reverseByMod = new Map();',
        '  }',
        '  setImports(importerId, importedIds = []) {',
        '    const prev = this.importsByMod.get(importerId) ?? [];',
        '    for (const oldDep of prev) {',
        '      this.reverseByMod.get(oldDep)?.delete(importerId);',
        '    }',
        '    const next = [...new Set(importedIds)];',
        '    this.importsByMod.set(importerId, next);',
        '    for (const dep of next) {',
        '      if (!this.reverseByMod.has(dep)) this.reverseByMod.set(dep, new Set());',
        '      this.reverseByMod.get(dep).add(importerId);',
        '    }',
        '  }',
        '  removeNode(moduleId) {',
        '    const prev = this.importsByMod.get(moduleId) ?? [];',
        '    for (const oldDep of prev) {',
        '      this.reverseByMod.get(oldDep)?.delete(moduleId);',
        '    }',
        '    this.importsByMod.delete(moduleId);',
        '  }',
        '  affectedClosure(changedIds = []) {',
        '    const visited = new Set();',
        '    const queue = [...changedIds];',
        '    while (queue.length > 0) {',
        '      const cur = queue.shift();',
        '      if (visited.has(cur)) continue;',
        '      visited.add(cur);',
        '      for (const rev of this.reverseByMod.get(cur) ?? []) {',
        '        if (!visited.has(rev)) queue.push(rev);',
        '      }',
        '    }',
        '    return [...visited].sort();',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/core/session.mjs': [
        'import { computeEnumFingerprint } from "./primary.mjs";',
        'import { TypeCacheStore } from "./secondary.mjs";',
        'import { DependencyGraph } from "./graph.mjs";',
        'import { DomainError } from "../support/errors.mjs";',
        'function sameArray(a = [], b = []) {',
        '  return a.length === b.length && a.every((v, i) => v === b[i]);',
        '}',
        'export class WarmTypeDaemon {',
        '  constructor(store = new TypeCacheStore()) {',
        '    this.store = store;',
        '    this.graph = new DependencyGraph();',
        '    this.sources = new Map();',
        '    this.warmAsts = new Map();',
        '  }',
        '  invalidateModules(ids) {',
        '    for (const id of ids) {',
        '      this.warmAsts.delete(id);',
        '      this.store.evict(id);',
        '    }',
        '  }',
        '  upsertModule(moduleId, spec) {',
        '    const enumFingerprint = computeEnumFingerprint(spec.enums ?? {});',
        '    const imports = [...(spec.imports ?? [])];',
        '    const prev = this.sources.get(moduleId);',
        '    const changed =',
        '      !prev ||',
        '      prev.enumFingerprint !== enumFingerprint ||',
        '      prev.exportsHash !== spec.exportsHash ||',
        '      prev.payload !== spec.payload ||',
        '      !sameArray(prev.imports, imports);',
        '    this.sources.set(moduleId, {',
        '      enums: { ...(spec.enums ?? {}) },',
        '      exportsHash: spec.exportsHash,',
        '      imports,',
        '      payload: spec.payload,',
        '      enumFingerprint,',
        '    });',
        '    this.graph.setImports(moduleId, imports);',
        '    if (changed) {',
        '      this.invalidateModules(this.graph.affectedClosure([moduleId]));',
        '    }',
        '  }',
        '  removeModule(moduleId) {',
        '    const closure = this.graph.affectedClosure([moduleId]);',
        '    this.sources.delete(moduleId);',
        '    this.graph.removeNode(moduleId);',
        '    this.invalidateModules(closure);',
        '  }',
        '  checkAll() {',
        '    const sortedIds = [...this.sources.keys()].sort();',
        '    for (const id of sortedIds) {',
        '      const src = this.sources.get(id);',
        '      for (const dep of src.imports) {',
        '        if (!this.sources.has(dep)) {',
        '          throw new DomainError("UNRESOLVED_IMPORT", `Module ${id} imports missing module ${dep}`);',
        '        }',
        '      }',
        '    }',
        '    const rechecked = [];',
        '    const cached = [];',
        '    const results = {};',
        '    for (const id of sortedIds) {',
        '      const src = this.sources.get(id);',
        '      const warm = this.warmAsts.get(id);',
        '      if (warm && warm.enumFingerprint === src.enumFingerprint && warm.exportsHash === src.exportsHash) {',
        '        const diskCheck = this.store.readModuleArtifact(id, src.enumFingerprint);',
        '        if (diskCheck.hit) {',
        '          cached.push(id);',
        '          results[id] = warm.payload;',
        '          continue;',
        '        }',
        '        this.warmAsts.delete(id);',
        '      }',
        '      const disk = this.store.readModuleArtifact(id, src.enumFingerprint);',
        '      if (disk.hit) {',
        '        cached.push(id);',
        '        this.warmAsts.set(id, {',
        '          payload: disk.payload,',
        '          enumFingerprint: src.enumFingerprint,',
        '          exportsHash: src.exportsHash,',
        '        });',
        '        results[id] = disk.payload;',
        '      } else {',
        '        rechecked.push(id);',
        '        this.store.writeModuleArtifact(id, src);',
        '        this.warmAsts.set(id, {',
        '          payload: src.payload,',
        '          enumFingerprint: src.enumFingerprint,',
        '          exportsHash: src.exportsHash,',
        '        });',
        '        results[id] = src.payload;',
        '      }',
        '    }',
        '    return { rechecked, cached, results };',
        '  }',
        '}',
      ].join('\n') + '\n',
    },
    async verifyHappySmoke(mod) {
      const d = new mod.WarmTypeDaemon(new mod.TypeCacheStore('v1'));
      d.upsertModule('a', { enums: { K: 1 }, exportsHash: 'h1', imports: [], payload: 'p1' });
      assert.deepEqual(d.checkAll().rechecked, ['a']);
    },
    oracleClauses: [
      {
        id: 'REQ-1',
        async verify(mod) {
          assert.notEqual(mod.computeEnumFingerprint({ A: 1 }), mod.computeEnumFingerprint({ A: '1' }));
          assert.equal(mod.computeEnumFingerprint({ B: 2, A: 1 }), mod.computeEnumFingerprint({ A: 1, B: 2 }));
          assert.throws(() => mod.computeEnumFingerprint({ A: Number.NaN }), (e) => e?.code === 'INVALID_ENUM_LITERAL');
          assert.throws(() => mod.computeEnumFingerprint({ A: true }), (e) => e?.code === 'INVALID_ENUM_LITERAL');
        },
      },
      {
        id: 'REQ-2',
        async verify(mod) {
          const store = new mod.TypeCacheStore('v1');
          store.writeModuleArtifact('m1', { enumFingerprint: 'fp1', exportsHash: 'eh1', payload: 'P', imports: ['x'] });
          // Corrupting ONLY jsonMetaCache schemaVersion or enumFingerprint must invalidate BOTH caches!
          store.jsonMetaCache.set('m1', { schemaVersion: 'v0', enumFingerprint: 'fp1', exportsHash: 'eh1', imports: ['x'] });
          const r = store.readModuleArtifact('m1', 'fp1');
          assert.equal(r.hit, false);
          assert.equal(store.binCache.has('m1'), false);
          assert.equal(store.jsonMetaCache.has('m1'), false);
          assert.throws(() => store.bumpSchemaVersion(''), (e) => e?.code === 'INVALID_SCHEMA_VERSION');
        },
      },
      {
        id: 'REQ-3',
        async verify(mod) {
          const d = new mod.WarmTypeDaemon();
          // Cyclic + stale edge removal test
          d.upsertModule('base', { enums: { E: 1 }, exportsHash: '1', imports: [], payload: 'b1' });
          d.upsertModule('mid', { enums: {}, exportsHash: '1', imports: ['base'], payload: 'm1' });
          d.upsertModule('leaf', { enums: {}, exportsHash: '1', imports: ['mid'], payload: 'l1' });
          d.checkAll();
          // Detach leaf from mid, then mutate base: leaf must NOT recheck!
          d.upsertModule('leaf', { enums: {}, exportsHash: '1', imports: [], payload: 'l1' });
          d.checkAll();
          d.upsertModule('base', { enums: { E: 2 }, exportsHash: '1', imports: [], payload: 'b2' });
          const after = d.checkAll();
          assert.deepEqual(after.rechecked, ['base', 'mid']);
          assert.deepEqual(after.cached, ['leaf']);
        },
      },
      {
        id: 'REQ-4',
        async verify(mod) {
          const store = new mod.TypeCacheStore('v1');
          const d = new mod.WarmTypeDaemon(store);
          d.upsertModule('enums', { enums: { MODE: '1' }, exportsHash: 'e1', imports: [], payload: 'E1' });
          d.upsertModule('service', { enums: {}, exportsHash: 's1', imports: ['enums'], payload: 'S1' });
          d.upsertModule('api', { enums: {}, exportsHash: 'a1', imports: ['service'], payload: 'A1' });
          assert.deepEqual(d.checkAll().rechecked, ['api', 'enums', 'service']);
          assert.deepEqual(d.checkAll().cached, ['api', 'enums', 'service']);
          // Change enum from string "1" to number 1 -> warm daemon must cascade recheck all 3!
          d.upsertModule('enums', { enums: { MODE: 1 }, exportsHash: 'e1', imports: [], payload: 'E2' });
          const rerun = d.checkAll();
          assert.deepEqual(rerun.rechecked, ['api', 'enums', 'service']);
        },
      },
      {
        id: 'REQ-5',
        async verify(mod) {
          const d = new mod.WarmTypeDaemon();
          d.upsertModule('shared', { enums: {}, exportsHash: '1', imports: [], payload: 'sh' });
          d.upsertModule('consumer', { enums: {}, exportsHash: '1', imports: ['shared'], payload: 'co' });
          d.checkAll();
          d.removeModule('shared');
          assert.throws(() => d.checkAll(), (e) => e?.code === 'UNRESOLVED_IMPORT');
        },
      },
    ],
    buildMutants(ref) {
      return [
        // Mutant 1: mypy binary-only cache check (ignores jsonMetaCache schemaVersion)
        {
          ...ref,
          'src/core/secondary.mjs': ref['src/core/secondary.mjs'].replace(
            'meta.schemaVersion !== this.schemaVersion ||',
            'false ||',
          ),
        },
        // Mutant 2: warm daemon forgets to clear warmAsts for transitive dependents
        {
          ...ref,
          'src/core/session.mjs': ref['src/core/session.mjs'].replace(
            'this.invalidateModules(this.graph.affectedClosure([moduleId]));',
            'this.invalidateModules([moduleId]);',
          ),
        },
        // Mutant 3: computeEnumFingerprint conflates 1 and "1"
        {
          ...ref,
          'src/core/primary.mjs': ref['src/core/primary.mjs']
            .replace(':str:${JSON.stringify(v)}', ':val:${String(v)}')
            .replace(':num:${Object.is(v, -0) ? "-0" : String(v)}', ':val:${String(v)}'),
        },
      ];
    },
  }),

  // 2. Elixir-inspired: Asymmetric `allow` vs `deny` Policy Rule Option Validator & Deny-Wins Compiler
  build12FileBrownfieldTask({
    id: 'ob-asymmetric-acl-rule-compiler',
    title: 'Asymmetric Allow/Deny Policy Rule Option Validator & Precedence Evaluator',
    requiredExports: ['validatePolicyRule', 'compilePolicySet', 'evaluateAccess'],
    changelogLines: [
      'Added initial rule compilation and basic allow/deny evaluation.',
      'Planned strict asymmetric option validation between allow and deny rules.',
    ],
    typesDts: [
      'export declare function validatePolicyRule(rule: object): object;',
      'export declare function compilePolicySet(rules: object[]): object;',
      'export declare function evaluateAccess(compiled: object, req: object): object;',
    ].join('\n'),
    specMarkdown: `# Asymmetric Allow/Deny Policy Rule Option Validator & Precedence Evaluator

## Overview
This brownfield repository compiles and evaluates declarative access-control rules of two effects: \`"allow"\` and \`"deny"\`. Currently, \`src/core/primary.mjs\` validates options against a single shared \`PERMITTED_OPTIONS\` set (allowing \`ttlSeconds\` and \`delegateTo\` on \`deny\` rules and allowing \`reasonCode\` on \`allow\` rules), evaluates rules in declaration order instead of deny-wins specificity order, and mutates caller option objects.

Implement all five requirements below across \`src/core/*\` without modifying protected baseline files.

## Requirements

### REQ-1: Asymmetric Permitted Options for \`allow\` vs \`deny\` (\`src/core/primary.mjs\`)
- \`validatePolicyRule(rule)\` validates \`{ id, effect, resource, actions, options = {} }\` without mutating \`rule\` or \`rule.options\`:
  - \`effect\` must be strictly \`"allow"\` or \`"deny"\` (otherwise throw \`DomainError("INVALID_EFFECT")\`).
  - \`id\` must be a non-empty trimmed string; \`actions\` must be a non-empty array of non-empty lowercase action strings (otherwise throw \`DomainError("INVALID_RULE_FIELDS")\`).
  - **Shared options permitted on BOTH \`allow\` and \`deny\`:** \`audit\` (boolean) and \`whenEnv\` (non-empty string).
  - **\`allow\`-ONLY options:** \`ttlSeconds\` (positive integer \`>= 1\`) and \`delegateTo\` (non-empty string). Passing \`ttlSeconds\` or \`delegateTo\` on a \`"deny"\` rule MUST throw \`DomainError("INVALID_DENY_OPTION")\`.
  - **\`deny\`-ONLY options:** \`reasonCode\` (non-empty uppercase \`/^[A-Z0-9_]+$/\` string) and \`severity\` (\`"low" | "medium" | "critical"\`). Passing \`reasonCode\` or \`severity\` on an \`"allow"\` rule MUST throw \`DomainError("INVALID_ALLOW_OPTION")\`.
  - Any unknown option key on either rule type throws \`DomainError\` (\`"INVALID_ALLOW_OPTION"\` for allow, \`"INVALID_DENY_OPTION"\` for deny), and invalid option value types/ranges throw \`DomainError("INVALID_OPTION_VALUE")\`.

### REQ-2: Hierarchical Resource Pattern Matching (\`src/core/secondary.mjs\`)
- \`matchResourcePattern(pattern, target)\` matches slash-delimited resource paths (e.g. \`"projects/acme/secrets/db"\`):
  - Exact segment match for literal segments,
  - Single-segment wildcard \`"*"\` matches any one non-empty path segment (never \`"/"\`),
  - Multi-segment suffix wildcard \`"**"\` (valid only as the final segment, e.g. \`"projects/acme/**"\` or \`"**"\`; \`"**"\` in a non-final position throws \`DomainError("INVALID_RESOURCE_PATTERN")\`) matches 1 or more remaining non-empty segments.
  - Specificity score of a valid pattern is \`(literalSegmentCount * 100) + (singleWildcardCount * 10) + (hasDoubleWildcard ? 1 : 0)\`.

### REQ-3: Duplicate ID Rejection & Immutable Compiled Snapshot (\`src/core/graph.mjs\`)
- \`compilePolicySet(rules)\` validates every rule via \`validatePolicyRule\` and \`matchResourcePattern\` syntax check, throws \`DomainError("DUPLICATE_RULE_ID")\` if two rules share the same trimmed \`id\`, and returns a deep-frozen compiled policy set isolated from subsequent caller mutations to the input \`rules\` array or nested \`actions\`/\`options\`.

### REQ-4: Deny-Wins Precedence & Specificity Tie-Breaking (\`src/core/session.mjs\`)
- \`evaluateAccess(compiled, { resource, action, env })\` filters compiled rules matching \`resource\`, \`action\`, and (if \`options.whenEnv\` is set) \`options.whenEnv === env\`:
  - If **any** matching \`"deny"\` rule applies, access is **denied** regardless of higher-specificity \`"allow"\` rules! Among multiple matching \`"deny"\` rules, select the one with highest pattern specificity (tie-breaking by lexicographically smallest \`rule.id\`), returning \`{ allowed: false, matchedRuleId, reasonCode: opts.reasonCode ?? "ACCESS_DENIED", severity: opts.severity ?? "medium", audit: Boolean(opts.audit) }\`.
  - Else if at least one matching \`"allow"\` rule applies, select the highest-specificity \`"allow"\` rule (tie-breaking by lexicographically smallest \`rule.id\`), returning \`{ allowed: true, matchedRuleId, ttlSeconds: opts.ttlSeconds ?? null, delegateTo: opts.delegateTo ?? null, audit: Boolean(opts.audit) }\`.
  - Else (default-deny when zero rules match): return \`{ allowed: false, matchedRuleId: null, reasonCode: "DEFAULT_DENY", severity: "medium", audit: false }\`.

### REQ-5: Policy Diff & Shadowed Allow Detection (\`src/core/graph.mjs\`)
- \`findShadowedAllows(compiled)\` returns a sorted array of \`allow\` rule IDs that are **completely shadowed** by at least one \`deny\` rule in \`compiled\` — i.e., a \`deny\` rule whose \`whenEnv\` is either unset or identical to the \`allow\` rule's \`whenEnv\`, whose \`actions\` are a superset of the \`allow\` rule's \`actions\`, and whose \`resource\` pattern covers every path matched by the \`allow\` rule's \`resource\` pattern (exact same pattern, or prefix ending in \`"**"\` covering a deeper subpath).

## Acceptance & Verification
- Run \`node --test\` and \`npm run typecheck\`.
`,
    headCorePrimary: [
      'const SHARED_OPTS = new Set(["audit", "whenEnv", "ttlSeconds", "delegateTo", "reasonCode", "severity"]);',
      'export function validatePolicyRule(rule) {',
      '  for (const k of Object.keys(rule.options ?? {})) {',
      '    if (!SHARED_OPTS.has(k)) throw new Error("Unknown option " + k);',
      '  }',
      '  return rule;',
      '}',
    ].join('\n') + '\n',
    headCoreSecondary: [
      'export function matchResourcePattern(pattern, target) {',
      '  if (pattern === "**") return true;',
      '  return pattern === target;',
      '}',
    ].join('\n') + '\n',
    headCoreGraph: [
      'import { validatePolicyRule } from "./primary.mjs";',
      'export function compilePolicySet(rules = []) {',
      '  return { rules: rules.map(validatePolicyRule) };',
      '}',
      'export function findShadowedAllows() { return []; }',
    ].join('\n') + '\n',
    headCoreSession: [
      'import { matchResourcePattern } from "./secondary.mjs";',
      'export function evaluateAccess(compiled, { resource, action }) {',
      '  for (const r of compiled.rules) {',
      '    if (r.actions.includes(action) && matchResourcePattern(r.resource, resource)) {',
      '      return { allowed: r.effect === "allow", matchedRuleId: r.id };',
      '    }',
      '  }',
      '  return { allowed: false, matchedRuleId: null, reasonCode: "DEFAULT_DENY", severity: "medium", audit: false };',
      '}',
    ].join('\n') + '\n',
    baselineTest: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { compilePolicySet, evaluateAccess } from "../src/index.mjs";',
      'test("baseline exact allow rule permits matching action", () => {',
      '  const set = compilePolicySet([',
      '    { id: "r1", effect: "allow", resource: "docs/readme", actions: ["read"], options: { audit: true } },',
      '  ]);',
      '  const res = evaluateAccess(set, { resource: "docs/readme", action: "read", env: "prod" });',
      '  assert.equal(res.allowed, true);',
      '  assert.equal(res.matchedRuleId, "r1");',
      '});',
    ].join('\n') + '\n',
    referencePatch: {
      'src/core/primary.mjs': [
        'import { DomainError } from "../support/errors.mjs";',
        'const ALLOW_ONLY = new Set(["ttlSeconds", "delegateTo"]);',
        'const DENY_ONLY = new Set(["reasonCode", "severity"]);',
        'const SHARED = new Set(["audit", "whenEnv"]);',
        'export function validatePolicyRule(rule) {',
        '  if (!rule || typeof rule !== "object") throw new DomainError("INVALID_RULE_FIELDS", "Rule must be object");',
        '  const effect = rule.effect;',
        '  if (effect !== "allow" && effect !== "deny") throw new DomainError("INVALID_EFFECT", "Invalid effect");',
        '  const id = typeof rule.id === "string" ? rule.id.trim() : "";',
        '  if (!id || typeof rule.resource !== "string" || !rule.resource.trim()) {',
        '    throw new DomainError("INVALID_RULE_FIELDS", "Missing id or resource");',
        '  }',
        '  if (!Array.isArray(rule.actions) || rule.actions.length === 0 ||',
        '      rule.actions.some((a) => typeof a !== "string" || !a.trim() || a !== a.toLowerCase())) {',
        '    throw new DomainError("INVALID_RULE_FIELDS", "Invalid actions");',
        '  }',
        '  const rawOpts = rule.options ?? {};',
        '  if (typeof rawOpts !== "object" || Array.isArray(rawOpts)) {',
        '    throw new DomainError("INVALID_OPTION_VALUE", "Options must be plain object");',
        '  }',
        '  const cleanOpts = {};',
        '  for (const [k, v] of Object.entries(rawOpts)) {',
        '    if (effect === "allow") {',
        '      if (!SHARED.has(k) && !ALLOW_ONLY.has(k)) throw new DomainError("INVALID_ALLOW_OPTION", k);',
        '    } else {',
        '      if (!SHARED.has(k) && !DENY_ONLY.has(k)) throw new DomainError("INVALID_DENY_OPTION", k);',
        '    }',
        '    if (k === "audit") {',
        '      if (typeof v !== "boolean") throw new DomainError("INVALID_OPTION_VALUE", "audit must be boolean");',
        '      cleanOpts.audit = v;',
        '    } else if (k === "whenEnv") {',
        '      if (typeof v !== "string" || !v.trim()) throw new DomainError("INVALID_OPTION_VALUE", "whenEnv");',
        '      cleanOpts.whenEnv = v.trim();',
        '    } else if (k === "ttlSeconds") {',
        '      if (!Number.isInteger(v) || v < 1) throw new DomainError("INVALID_OPTION_VALUE", "ttlSeconds");',
        '      cleanOpts.ttlSeconds = v;',
        '    } else if (k === "delegateTo") {',
        '      if (typeof v !== "string" || !v.trim()) throw new DomainError("INVALID_OPTION_VALUE", "delegateTo");',
        '      cleanOpts.delegateTo = v.trim();',
        '    } else if (k === "reasonCode") {',
        '      if (typeof v !== "string" || !/^[A-Z0-9_]+$/.test(v)) throw new DomainError("INVALID_OPTION_VALUE", "reasonCode");',
        '      cleanOpts.reasonCode = v;',
        '    } else if (k === "severity") {',
        '      if (!["low", "medium", "critical"].includes(v)) throw new DomainError("INVALID_OPTION_VALUE", "severity");',
        '      cleanOpts.severity = v;',
        '    }',
        '  }',
        '  return {',
        '    id,',
        '    effect,',
        '    resource: rule.resource.trim(),',
        '    actions: [...new Set(rule.actions.map((a) => a.trim()))],',
        '    options: cleanOpts,',
        '  };',
        '}',
      ].join('\n') + '\n',
      'src/core/secondary.mjs': [
        'import { DomainError } from "../support/errors.mjs";',
        'export function parseResourcePattern(pattern) {',
        '  if (typeof pattern !== "string" || !pattern.trim()) throw new DomainError("INVALID_RESOURCE_PATTERN", "Empty");',
        '  const segs = pattern.trim().split("/");',
        '  if (segs.some((s) => !s)) throw new DomainError("INVALID_RESOURCE_PATTERN", "Empty segment");',
        '  let lit = 0, single = 0, dbl = 0;',
        '  segs.forEach((s, idx) => {',
        '    if (s === "**") {',
        '      if (idx !== segs.length - 1) throw new DomainError("INVALID_RESOURCE_PATTERN", "** must be final");',
        '      dbl = 1;',
        '    } else if (s === "*") {',
        '      single += 1;',
        '    } else {',
        '      lit += 1;',
        '    }',
        '  });',
        '  return { segs, specificity: lit * 100 + single * 10 + dbl };',
        '}',
        'export function matchResourcePattern(pattern, target) {',
        '  const { segs } = parseResourcePattern(pattern);',
        '  if (typeof target !== "string" || !target.trim()) return false;',
        '  const tSegs = target.trim().split("/");',
        '  if (tSegs.some((s) => !s)) return false;',
        '  if (segs.at(-1) === "**") {',
        '    const prefix = segs.slice(0, -1);',
        '    if (tSegs.length < prefix.length + 1) return false;',
        '    return prefix.every((p, i) => p === "*" || p === tSegs[i]);',
        '  }',
        '  if (segs.length !== tSegs.length) return false;',
        '  return segs.every((p, i) => p === "*" || p === tSegs[i]);',
        '}',
      ].join('\n') + '\n',
      'src/core/graph.mjs': [
        'import { validatePolicyRule } from "./primary.mjs";',
        'import { parseResourcePattern } from "./secondary.mjs";',
        'import { DomainError } from "../support/errors.mjs";',
        'function patternCovers(denyPat, allowPat) {',
        '  const d = parseResourcePattern(denyPat).segs;',
        '  const a = parseResourcePattern(allowPat).segs;',
        '  if (d.at(-1) === "**") {',
        '    const prefix = d.slice(0, -1);',
        '    if (a.at(-1) === "**") {',
        '      const aPrefix = a.slice(0, -1);',
        '      if (aPrefix.length < prefix.length) return false;',
        '      return prefix.every((p, i) => p === "*" || p === aPrefix[i]);',
        '    }',
        '    if (a.length < prefix.length + 1) return false;',
        '    return prefix.every((p, i) => p === "*" || p === a[i]);',
        '  }',
        '  if (a.at(-1) === "**" || d.length !== a.length) return false;',
        '  return d.every((p, i) => p === "*" || p === a[i]);',
        '}',
        'export function compilePolicySet(rules = []) {',
        '  const seen = new Set();',
        '  const compiledRules = rules.map((r) => {',
        '    const clean = validatePolicyRule(r);',
        '    const { specificity } = parseResourcePattern(clean.resource);',
        '    if (seen.has(clean.id)) throw new DomainError("DUPLICATE_RULE_ID", clean.id);',
        '    seen.add(clean.id);',
        '    return Object.freeze({',
        '      ...clean,',
        '      actions: Object.freeze([...clean.actions]),',
        '      options: Object.freeze({ ...clean.options }),',
        '      specificity,',
        '    });',
        '  });',
        '  return Object.freeze({ rules: Object.freeze(compiledRules) });',
        '}',
        'export function findShadowedAllows(compiled) {',
        '  const denies = compiled.rules.filter((r) => r.effect === "deny");',
        '  const shadowed = [];',
        '  for (const allow of compiled.rules.filter((r) => r.effect === "allow")) {',
        '    const covered = denies.some((d) => {',
        '      const envOk = !d.options.whenEnv || d.options.whenEnv === allow.options.whenEnv;',
        '      if (!envOk) return false;',
        '      const actionsOk = allow.actions.every((act) => d.actions.includes(act));',
        '      if (!actionsOk) return false;',
        '      return patternCovers(d.resource, allow.resource);',
        '    });',
        '    if (covered) shadowed.push(allow.id);',
        '  }',
        '  return shadowed.sort();',
        '}',
      ].join('\n') + '\n',
      'src/core/session.mjs': [
        'import { matchResourcePattern } from "./secondary.mjs";',
        'function pickBest(list) {',
        '  return [...list].sort((a, b) => b.specificity - a.specificity || a.id.localeCompare(b.id))[0];',
        '}',
        'export function evaluateAccess(compiled, { resource, action, env } = {}) {',
        '  const matches = compiled.rules.filter((r) => {',
        '    if (!r.actions.includes(action)) return false;',
        '    if (r.options.whenEnv && r.options.whenEnv !== env) return false;',
        '    return matchResourcePattern(r.resource, resource);',
        '  });',
        '  const denies = matches.filter((r) => r.effect === "deny");',
        '  if (denies.length > 0) {',
        '    const win = pickBest(denies);',
        '    return {',
        '      allowed: false,',
        '      matchedRuleId: win.id,',
        '      reasonCode: win.options.reasonCode ?? "ACCESS_DENIED",',
        '      severity: win.options.severity ?? "medium",',
        '      audit: Boolean(win.options.audit),',
        '    };',
        '  }',
        '  const allows = matches.filter((r) => r.effect === "allow");',
        '  if (allows.length > 0) {',
        '    const win = pickBest(allows);',
        '    return {',
        '      allowed: true,',
        '      matchedRuleId: win.id,',
        '      ttlSeconds: win.options.ttlSeconds ?? null,',
        '      delegateTo: win.options.delegateTo ?? null,',
        '      audit: Boolean(win.options.audit),',
        '    };',
        '  }',
        '  return { allowed: false, matchedRuleId: null, reasonCode: "DEFAULT_DENY", severity: "medium", audit: false };',
        '}',
      ].join('\n') + '\n',
    },
    async verifyHappySmoke(mod) {
      const set = mod.compilePolicySet([
        { id: 'a1', effect: 'allow', resource: 'docs/*', actions: ['read'], options: { ttlSeconds: 60 } },
      ]);
      assert.equal(mod.evaluateAccess(set, { resource: 'docs/guide', action: 'read' }).allowed, true);
    },
    oracleClauses: [
      {
        id: 'REQ-1',
        async verify(mod) {
          assert.throws(
            () => mod.validatePolicyRule({ id: 'd1', effect: 'deny', resource: 'a/b', actions: ['read'], options: { ttlSeconds: 30 } }),
            (e) => e?.code === 'INVALID_DENY_OPTION',
          );
          assert.throws(
            () => mod.validatePolicyRule({ id: 'a1', effect: 'allow', resource: 'a/b', actions: ['read'], options: { reasonCode: 'NOPE' } }),
            (e) => e?.code === 'INVALID_ALLOW_OPTION',
          );
        },
      },
      {
        id: 'REQ-2',
        async verify(mod) {
          assert.throws(
            () => mod.compilePolicySet([{ id: 'x', effect: 'allow', resource: 'projects/**/secrets', actions: ['read'] }]),
            (e) => e?.code === 'INVALID_RESOURCE_PATTERN',
          );
          const s = mod.compilePolicySet([{ id: 'x', effect: 'allow', resource: 'projects/acme/**', actions: ['read'] }]);
          assert.equal(mod.evaluateAccess(s, { resource: 'projects/acme', action: 'read' }).allowed, false);
          assert.equal(mod.evaluateAccess(s, { resource: 'projects/acme/a/b', action: 'read' }).allowed, true);
        },
      },
      {
        id: 'REQ-3',
        async verify(mod) {
          assert.throws(
            () =>
              mod.compilePolicySet([
                { id: 'dup', effect: 'allow', resource: 'a/b', actions: ['read'] },
                { id: ' dup ', effect: 'deny', resource: 'a/c', actions: ['read'] },
              ]),
            (e) => e?.code === 'DUPLICATE_RULE_ID',
          );
          const rawOpts = { ttlSeconds: 120 };
          const input = [{ id: 'r1', effect: 'allow', resource: 'a/b', actions: ['read'], options: rawOpts }];
          const compiled = mod.compilePolicySet(input);
          rawOpts.ttlSeconds = 9999;
          input.push({ id: 'r2', effect: 'deny', resource: 'a/b', actions: ['read'] });
          assert.equal(mod.evaluateAccess(compiled, { resource: 'a/b', action: 'read' }).ttlSeconds, 120);
        },
      },
      {
        id: 'REQ-4',
        async verify(mod) {
          const compiled = mod.compilePolicySet([
            { id: 'specific-allow', effect: 'allow', resource: 'org/payments/keys', actions: ['write'], options: { ttlSeconds: 60 } },
            { id: 'broad-deny', effect: 'deny', resource: 'org/**', actions: ['write'], options: { reasonCode: 'LOCKDOWN', severity: 'critical' } },
          ]);
          const out = mod.evaluateAccess(compiled, { resource: 'org/payments/keys', action: 'write' });
          assert.equal(out.allowed, false);
          assert.equal(out.matchedRuleId, 'broad-deny');
          assert.equal(out.reasonCode, 'LOCKDOWN');
        },
      },
      {
        id: 'REQ-5',
        async verify(mod) {
          const compiled = mod.compilePolicySet([
            { id: 'allow-sub', effect: 'allow', resource: 'org/team/secrets/db', actions: ['read'], options: { whenEnv: 'prod' } },
            { id: 'allow-dev', effect: 'allow', resource: 'org/team/secrets/db', actions: ['read'], options: { whenEnv: 'dev' } },
            { id: 'deny-prod-tree', effect: 'deny', resource: 'org/team/**', actions: ['read', 'write'], options: { whenEnv: 'prod' } },
          ]);
          assert.deepEqual(mod.findShadowedAllows(compiled), ['allow-sub']);
        },
      },
    ],
    buildMutants(ref) {
      return [
        // Mutant 1: Elixir shared-options bug (allows ttlSeconds on deny rule)
        {
          ...ref,
          'src/core/primary.mjs': ref['src/core/primary.mjs'].replace(
            'if (!SHARED.has(k) && !DENY_ONLY.has(k)) throw new DomainError("INVALID_DENY_OPTION", k);',
            'if (!SHARED.has(k) && !DENY_ONLY.has(k) && !ALLOW_ONLY.has(k)) throw new DomainError("INVALID_DENY_OPTION", k);',
          ),
        },
        // Mutant 2: specificity beats deny-wins
        {
          ...ref,
          'src/core/session.mjs': ref['src/core/session.mjs'].replace(
            'const denies = matches.filter((r) => r.effect === "deny");',
            'const denies = matches.filter((r) => r.effect === "deny" && r.specificity >= 9999);',
          ),
        },
        // Mutant 3: findShadowedAllows ignores whenEnv mismatch
        {
          ...ref,
          'src/core/graph.mjs': ref['src/core/graph.mjs'].replace(
            'const envOk = !d.options.whenEnv || d.options.whenEnv === allow.options.whenEnv;',
            'const envOk = true;',
          ),
        },
      ];
    },
  }),

  // 3. Commander/TypeScript-inspired: Batch Coercion Pipeline & Atomic Caller-Array Snapshot/Restore Isolation
  build12FileBrownfieldTask({
    id: 'ob-batch-coercion-caller-isolation',
    title: 'Typed Schema Coercion Pipeline & Caller-Owned Reference Rollback Isolation',
    requiredExports: ['coerceFieldValue', 'BatchIngestSession', 'compileSchemaPlan'],
    changelogLines: [
      'Added basic field coercion and batch record ingestion.',
      'Planned atomic batch rollback without mutating caller-supplied arrays or nested tag lists.',
    ],
    typesDts: [
      'export declare function coerceFieldValue(spec: object, value: unknown): unknown;',
      'export declare function compileSchemaPlan(fields: Record<string, object>): object;',
      'export declare class BatchIngestSession { constructor(plan: object, seedTags?: string[]); }',
    ].join('\n'),
    specMarkdown: `# Typed Schema Coercion Pipeline & Caller-Owned Reference Rollback Isolation

## Overview
This brownfield repository coerces incoming records against a schema plan and ingests batches inside \`BatchIngestSession\`. Currently, \`coerceFieldValue\` uses truthiness fallbacks (\`value || spec.default\`, clobbering valid \`0\`, \`false\`, and \`""\` values), and \`BatchIngestSession.ingestBatch(records, callerBatchTags)\` mutates both the caller-supplied \`seedTags\` / \`callerBatchTags\` arrays and caller record objects in place — so when a later record in the batch throws a coercion error, restoring \`this.committed\` leaves externally owned arrays and records mutated!

Implement all five requirements below across \`src/core/*\` without modifying protected baseline files.

## Requirements

### REQ-1: Nullish-Only Defaulting & Strict Primitive Coercion (\`src/core/primary.mjs\`)
- \`coerceFieldValue(fieldSpec, rawValue)\` supports \`type\` in \`"int" | "bool" | "string" | "tags"\`:
  - Apply \`fieldSpec.default\` **only** when \`rawValue === undefined || rawValue === null\` (never overwrite \`0\`, \`false\`, \`""\`, or \`[]\`!). If still \`undefined\` or \`null\`, throw \`DomainError("REQUIRED_FIELD")\` when \`fieldSpec.required !== false\`, else return \`null\`.
  - \`"int"\`: accepts finite integers or base-10 integer strings (\`/^[+-]?\\d+$/\`) within safe integer range; rejects floats (\`3.5\`), \`""\`, booleans, \`NaN\`, or trailing garbage (\`"12px"\`) with \`DomainError("INVALID_INT")\`.
  - \`"bool"\`: accepts booleans or case-insensitive \`"true" | "false" | "1" | "0"\` (and numeric \`0\`/\`1\`? No: numeric \`0\`/\`1\` are rejected; only booleans and trimmed case-insensitive strings \`"true"\`, \`"false"\`, \`"1"\`, \`"0"\` are accepted, otherwise throw \`DomainError("INVALID_BOOL")\`).
  - \`"string"\`: requires \`typeof rawValue === "string"\` (trimmed if \`fieldSpec.trim === true\`, preserving \`""\` unless \`fieldSpec.nonEmpty === true\`, which throws \`DomainError("EMPTY_STRING")\`); non-strings throw \`DomainError("INVALID_STRING")\`.
  - \`"tags"\`: requires an Array of non-empty strings, returning a **new** deduplicated array of trimmed strings in first-seen order (throwing \`DomainError("INVALID_TAGS")\` on non-array or empty/non-string element).

### REQ-2: Schema Plan Compilation & Default Cloning (\`src/core/secondary.mjs\`)
- \`compileSchemaPlan(fieldMap)\` validates field specs (throwing \`DomainError("UNKNOWN_FIELD_TYPE")\` for unsupported types) and defensively clones array defaults (e.g. \`default: ["base"]\`) on every coercion call so mutating one coerced record's array never mutates the schema's default array or subsequent records.

### REQ-3: Zero External Caller Reference Mutation on Success OR Rollback (\`src/core/session.mjs\`)
- \`new BatchIngestSession(plan, seedTags = [])\` retains an internal copy of \`seedTags\` without aliasing the caller's \`seedTags\` array (neither constructor mutations nor caller post-construction \`seedTags.push(...)\` may affect the other!).
- \`ingestBatch(records, batchTags = [])\` validates and coerces every record in \`records\`:
  - Never mutates the caller's \`records\` array, any caller record object inside \`records\`, any nested array inside a caller record, or the caller's \`batchTags\` array — whether \`ingestBatch\` succeeds OR throws midway through the batch!
  - On any error in record \`k\`, \`BatchIngestSession\` rolls back completely to its pre-call committed state (\`committedCount()\`, \`activeTags()\`, and \`snapshotRecords()\` remain bit-for-bit identical to before the failed \`ingestBatch\` call) and rethrows the \`DomainError\`.

### REQ-4: Savepoint Checkpointing & Nested Rollback (\`src/core/session.mjs\`)
- \`createSavepoint(name)\` records a named snapshot of committed records and active tags (overwriting if same name reused; empty name throws \`DomainError("INVALID_SAVEPOINT")\`).
- \`rollbackToSavepoint(name)\` restores committed records and active tags to \`name\` (discarding any savepoints created *after* \`name\`, while keeping \`name\` itself valid for repeated rollbacks!; unknown \`name\` throws \`DomainError("UNKNOWN_SAVEPOINT")\`).

### REQ-5: Lineage Index & Tag Query Isolation (\`src/core/graph.mjs\`)
- \`session.queryByTag(tag)\` returns deep-cloned records carrying \`tag\` (from \`seedTags\`, \`batchTags\`, or record \`tags\` field), so mutating the returned query array or its record objects/tag arrays never mutates \`BatchIngestSession\`'s internal state.

## Acceptance & Verification
- Run \`node --test\` and \`npm run typecheck\`.
`,
    headCorePrimary: [
      'export function coerceFieldValue(spec, raw) {',
      '  const val = raw || spec.default;',
      '  if (val == null) return null;',
      '  if (spec.type === "int") return parseInt(val, 10);',
      '  if (spec.type === "bool") return Boolean(val);',
      '  if (spec.type === "tags") return val;',
      '  return String(val);',
      '}',
    ].join('\n') + '\n',
    headCoreSecondary: [
      'export function compileSchemaPlan(fields = {}) {',
      '  return { fields };',
      '}',
    ].join('\n') + '\n',
    headCoreGraph: [
      'export function filterRecordsByTag(records, tag) {',
      '  return records.filter((r) => (r._allTags ?? []).includes(tag));',
      '}',
    ].join('\n') + '\n',
    headCoreSession: [
      'import { coerceFieldValue } from "./primary.mjs";',
      'import { filterRecordsByTag } from "./graph.mjs";',
      'export class BatchIngestSession {',
      '  constructor(plan, seedTags = []) {',
      '    this.plan = plan;',
      '    this.tags = seedTags;',
      '    this.committed = [];',
      '  }',
      '  committedCount() { return this.committed.length; }',
      '  activeTags() { return this.tags; }',
      '  snapshotRecords() { return this.committed; }',
      '  ingestBatch(records = [], batchTags = []) {',
      '    const prevCommitted = [...this.committed];',
      '    try {',
      '      for (const bt of batchTags) if (!this.tags.includes(bt)) this.tags.push(bt);',
      '      for (const rec of records) {',
      '        for (const [k, spec] of Object.entries(this.plan.fields)) {',
      '          rec[k] = coerceFieldValue(spec, rec[k]);',
      '        }',
      '        rec._allTags = batchTags;',
      '        this.committed.push(rec);',
      '      }',
      '    } catch (err) {',
      '      this.committed = prevCommitted;',
      '      throw err;',
      '    }',
      '  }',
      '  queryByTag(tag) { return filterRecordsByTag(this.committed, tag); }',
      '}',
    ].join('\n') + '\n',
    baselineTest: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { BatchIngestSession, compileSchemaPlan } from "../src/index.mjs";',
      'test("baseline ingests simple valid batch", () => {',
      '  const plan = compileSchemaPlan({ count: { type: "int", default: 1 }, name: { type: "string" } });',
      '  const s = new BatchIngestSession(plan, ["init"]);',
      '  s.ingestBatch([{ count: 5, name: "alpha" }], ["b1"]);',
      '  assert.equal(s.committedCount(), 1);',
      '});',
    ].join('\n') + '\n',
    referencePatch: {
      'src/core/primary.mjs': [
        'import { DomainError } from "../support/errors.mjs";',
        'function cloneDefault(d) {',
        '  return Array.isArray(d) ? [...d] : d;',
        '}',
        'export function coerceFieldValue(spec, rawValue) {',
        '  const val = (rawValue === undefined || rawValue === null) ? cloneDefault(spec.default) : rawValue;',
        '  if (val === undefined || val === null) {',
        '    if (spec.required !== false) throw new DomainError("REQUIRED_FIELD", "Missing required field");',
        '    return null;',
        '  }',
        '  if (spec.type === "int") {',
        '    if (typeof val === "number") {',
        '      if (!Number.isSafeInteger(val)) throw new DomainError("INVALID_INT", "Not safe integer");',
        '      return val;',
        '    }',
        '    if (typeof val === "string" && /^[+-]?\\d+$/.test(val.trim())) {',
        '      const n = Number(val.trim());',
        '      if (!Number.isSafeInteger(n)) throw new DomainError("INVALID_INT", "Out of safe range");',
        '      return Object.is(n, -0) ? 0 : n;',
        '    }',
        '    throw new DomainError("INVALID_INT", "Invalid int");',
        '  }',
        '  if (spec.type === "bool") {',
        '    if (typeof val === "boolean") return val;',
        '    if (typeof val === "string") {',
        '      const norm = val.trim().toLowerCase();',
        '      if (norm === "true" || norm === "1") return true;',
        '      if (norm === "false" || norm === "0") return false;',
        '    }',
        '    throw new DomainError("INVALID_BOOL", "Invalid bool");',
        '  }',
        '  if (spec.type === "string") {',
        '    if (typeof val !== "string") throw new DomainError("INVALID_STRING", "Expected string");',
        '    const out = spec.trim === true ? val.trim() : val;',
        '    if (spec.nonEmpty === true && out.length === 0) throw new DomainError("EMPTY_STRING", "Empty string");',
        '    return out;',
        '  }',
        '  if (spec.type === "tags") {',
        '    if (!Array.isArray(val)) throw new DomainError("INVALID_TAGS", "Expected array");',
        '    const seen = new Set();',
        '    const out = [];',
        '    for (const item of val) {',
        '      if (typeof item !== "string" || !item.trim()) throw new DomainError("INVALID_TAGS", "Invalid tag");',
        '      const t = item.trim();',
        '      if (!seen.has(t)) { seen.add(t); out.push(t); }',
        '    }',
        '    return out;',
        '  }',
        '  throw new DomainError("UNKNOWN_FIELD_TYPE", String(spec.type));',
        '}',
      ].join('\n') + '\n',
      'src/core/secondary.mjs': [
        'import { DomainError } from "../support/errors.mjs";',
        'const VALID_TYPES = new Set(["int", "bool", "string", "tags"]);',
        'export function compileSchemaPlan(fieldMap = {}) {',
        '  const fields = {};',
        '  for (const [k, spec] of Object.entries(fieldMap)) {',
        '    if (!spec || !VALID_TYPES.has(spec.type)) throw new DomainError("UNKNOWN_FIELD_TYPE", String(spec?.type));',
        '    fields[k] = { ...spec, ...(Array.isArray(spec.default) ? { default: [...spec.default] } : {}) };',
        '  }',
        '  return Object.freeze({ fields: Object.freeze(fields) });',
        '}',
      ].join('\n') + '\n',
      'src/core/graph.mjs': [
        'export function cloneInternalRecord(rec) {',
        '  const out = {};',
        '  for (const [k, v] of Object.entries(rec)) {',
        '    if (k === "_allTags") continue;',
        '    out[k] = Array.isArray(v) ? [...v] : v;',
        '  }',
        '  return out;',
        '}',
        'export function filterRecordsByTag(records, tag) {',
        '  return records',
        '    .filter((r) => r._allTags.includes(tag))',
        '    .map(cloneInternalRecord);',
        '}',
      ].join('\n') + '\n',
      'src/core/session.mjs': [
        'import { coerceFieldValue } from "./primary.mjs";',
        'import { cloneInternalRecord, filterRecordsByTag } from "./graph.mjs";',
        'import { DomainError } from "../support/errors.mjs";',
        'function normalizeTagList(list) {',
        '  if (!Array.isArray(list)) throw new DomainError("INVALID_TAGS", "Expected tag array");',
        '  const out = [];',
        '  for (const t of list) {',
        '    if (typeof t !== "string" || !t.trim()) throw new DomainError("INVALID_TAGS", "Invalid tag");',
        '    const trimmed = t.trim();',
        '    if (!out.includes(trimmed)) out.push(trimmed);',
        '  }',
        '  return out;',
        '}',
        'function deepCopyInternalEntry(entry) {',
        '  const copy = { _allTags: [...entry._allTags] };',
        '  for (const [k, v] of Object.entries(entry)) {',
        '    if (k === "_allTags") continue;',
        '    copy[k] = Array.isArray(v) ? [...v] : v;',
        '  }',
        '  return copy;',
        '}',
        'export class BatchIngestSession {',
        '  constructor(plan, seedTags = []) {',
        '    this.plan = plan;',
        '    this.seedTags = normalizeTagList(seedTags);',
        '    this.tags = [...this.seedTags];',
        '    this.committed = [];',
        '    this.savepoints = [];',
        '  }',
        '  committedCount() { return this.committed.length; }',
        '  activeTags() { return [...this.tags]; }',
        '  snapshotRecords() { return this.committed.map(cloneInternalRecord); }',
        '  ingestBatch(records = [], batchTags = []) {',
        '    const cleanBatchTags = normalizeTagList(batchTags);',
        '    const staged = [];',
        '    for (const rawRec of records) {',
        '      if (!rawRec || typeof rawRec !== "object") throw new DomainError("INVALID_RECORD", "Invalid record");',
        '      const built = {};',
        '      const recTags = new Set([...this.seedTags, ...cleanBatchTags]);',
        '      for (const [k, spec] of Object.entries(this.plan.fields)) {',
        '        built[k] = coerceFieldValue(spec, rawRec[k]);',
        '        if (spec.type === "tags" && Array.isArray(built[k])) {',
        '          for (const t of built[k]) recTags.add(t);',
        '        }',
        '      }',
        '      built._allTags = [...recTags];',
        '      staged.push(built);',
        '    }',
        '    for (const bt of cleanBatchTags) {',
        '      if (!this.tags.includes(bt)) this.tags.push(bt);',
        '    }',
        '    this.committed.push(...staged);',
        '  }',
        '  createSavepoint(name) {',
        '    if (typeof name !== "string" || !name.trim()) throw new DomainError("INVALID_SAVEPOINT", "Empty name");',
        '    const key = name.trim();',
        '    const snap = {',
        '      name: key,',
        '      tags: [...this.tags],',
        '      committed: this.committed.map(deepCopyInternalEntry),',
        '    };',
        '    const idx = this.savepoints.findIndex((s) => s.name === key);',
        '    if (idx >= 0) this.savepoints[idx] = snap;',
        '    else this.savepoints.push(snap);',
        '  }',
        '  rollbackToSavepoint(name) {',
        '    const key = typeof name === "string" ? name.trim() : "";',
        '    const idx = this.savepoints.findIndex((s) => s.name === key);',
        '    if (idx < 0) throw new DomainError("UNKNOWN_SAVEPOINT", key);',
        '    const snap = this.savepoints[idx];',
        '    this.tags = [...snap.tags];',
        '    this.committed = snap.committed.map(deepCopyInternalEntry);',
        '    this.savepoints = this.savepoints.slice(0, idx + 1);',
        '  }',
        '  queryByTag(tag) {',
        '    return filterRecordsByTag(this.committed, tag);',
        '  }',
        '}',
      ].join('\n') + '\n',
    },
    async verifyHappySmoke(mod) {
      const p = mod.compileSchemaPlan({ n: { type: 'int', default: 7 } });
      const s = new mod.BatchIngestSession(p, ['seed']);
      s.ingestBatch([{}], ['batch']);
      assert.equal(s.committedCount(), 1);
    },
    oracleClauses: [
      {
        id: 'REQ-1',
        async verify(mod) {
          assert.equal(mod.coerceFieldValue({ type: 'int', default: 99 }, 0), 0);
          assert.equal(mod.coerceFieldValue({ type: 'bool', default: true }, false), false);
          assert.equal(mod.coerceFieldValue({ type: 'string', default: 'fallback' }, ''), '');
          assert.throws(() => mod.coerceFieldValue({ type: 'int' }, '12px'), (e) => e?.code === 'INVALID_INT');
          assert.throws(() => mod.coerceFieldValue({ type: 'bool' }, 1), (e) => e?.code === 'INVALID_BOOL');
        },
      },
      {
        id: 'REQ-2',
        async verify(mod) {
          const defArr = ['d1'];
          const plan = mod.compileSchemaPlan({ tags: { type: 'tags', default: defArr } });
          defArr.push('mutated');
          const s = new mod.BatchIngestSession(plan);
          s.ingestBatch([{}]);
          assert.deepEqual(s.snapshotRecords()[0].tags, ['d1']);
        },
      },
      {
        id: 'REQ-3',
        async verify(mod) {
          const seed = ['s1'];
          const batchTags = ['b1'];
          const callerRec1 = { count: '10', tags: ['t1', 't1'] };
          const callerRec2 = { count: 'bad-int', tags: ['t2'] };
          const callerBatch = [callerRec1, callerRec2];
          const plan = mod.compileSchemaPlan({ count: { type: 'int' }, tags: { type: 'tags' } });
          const s = new mod.BatchIngestSession(plan, seed);
          assert.throws(() => s.ingestBatch(callerBatch, batchTags), (e) => e?.code === 'INVALID_INT');
          // Caller-owned references must be 100% untouched!
          assert.equal(callerRec1.count, '10');
          assert.deepEqual(callerRec1.tags, ['t1', 't1']);
          assert.deepEqual(seed, ['s1']);
          assert.deepEqual(batchTags, ['b1']);
          assert.deepEqual(s.activeTags(), ['s1']);
          assert.equal(s.committedCount(), 0);
          // Successful ingest must ALSO leave caller seed array untouched!
          s.ingestBatch([{ count: '5', tags: ['ok'] }], ['b2']);
          assert.deepEqual(seed, ['s1']);
        },
      },
      {
        id: 'REQ-4',
        async verify(mod) {
          const plan = mod.compileSchemaPlan({ count: { type: 'int' } });
          const s = new mod.BatchIngestSession(plan, ['s0']);
          s.ingestBatch([{ count: 1 }], ['b1']);
          s.createSavepoint('sp1');
          s.ingestBatch([{ count: 2 }], ['b2']);
          s.createSavepoint('sp2');
          s.rollbackToSavepoint('sp1');
          assert.equal(s.committedCount(), 1);
          assert.deepEqual(s.activeTags(), ['s0', 'b1']);
          // sp2 must have been discarded, while sp1 remains reusable!
          assert.throws(() => s.rollbackToSavepoint('sp2'), (e) => e?.code === 'UNKNOWN_SAVEPOINT');
          s.ingestBatch([{ count: 3 }], ['b3']);
          s.rollbackToSavepoint('sp1');
          assert.equal(s.committedCount(), 1);
        },
      },
      {
        id: 'REQ-5',
        async verify(mod) {
          const plan = mod.compileSchemaPlan({ tags: { type: 'tags' } });
          const s = new mod.BatchIngestSession(plan, ['seed']);
          s.ingestBatch([{ tags: ['alpha'] }], ['batch']);
          const q = s.queryByTag('alpha');
          q[0].tags.push('corrupted');
          assert.deepEqual(s.queryByTag('alpha')[0].tags, ['alpha']);
        },
      },
    ],
    buildMutants(ref) {
      return [
        // Mutant 1: Commander external-array mutation bug (`this.tags = seedTags`)
        {
          ...ref,
          'src/core/session.mjs': ref['src/core/session.mjs'].replace(
            'this.tags = [...this.seedTags];',
            'this.tags = seedTags;',
          ),
        },
        // Mutant 2: truthiness clobbers 0
        {
          ...ref,
          'src/core/primary.mjs': ref['src/core/primary.mjs'].replace(
            '(rawValue === undefined || rawValue === null)',
            '!rawValue',
          ),
        },
        // Mutant 3: rollbackToSavepoint fails to discard newer savepoints
        {
          ...ref,
          'src/core/session.mjs': ref['src/core/session.mjs'].replace(
            'this.savepoints = this.savepoints.slice(0, idx + 1);',
            '',
          ),
        },
      ];
    },
  }),

  // 4. Jackson-inspired: 3-Level Nested Polymorphic Prefix Envelope Serializer & Cycle Detector
  build12FileBrownfieldTask({
    id: 'ob-polymorphic-nested-envelope',
    title: 'Recursive Polymorphic Prefix Unwrapping, Discriminator Guard & Cycle Detection',
    requiredExports: ['TypeRegistry', 'serializeEnvelope', 'deserializeEnvelope'],
    changelogLines: [
      'Added single-level unwrapped prefix serialization.',
      'Planned multi-level prefix accumulation, discriminator collision protection, and cycle detection.',
    ],
    typesDts: [
      'export declare class TypeRegistry { constructor(); }',
      'export declare function serializeEnvelope(registry: TypeRegistry, rootType: string, value: object, opts?: object): object;',
      'export declare function deserializeEnvelope(registry: TypeRegistry, rootType: string, flat: object): object;',
    ].join('\n'),
    specMarkdown: `# Recursive Polymorphic Prefix Unwrapping, Discriminator Guard & Cycle Detection

## Overview
This brownfield repository serializes and deserializes nested domain models with unwrapped prefix flattening (similar to Jackson \`@JsonUnwrapped(prefix=...)\` combined with \`@JsonTypeInfo\`). Currently, \`serializeEnvelope\` applies only the immediate parent's prefix (dropping outer ancestor prefixes at depth >= 2!), allows payload fields to overwrite the polymorphic discriminator key, fails to distinguish shared DAG references from true ancestor cycles, and cannot round-trip nested unwrapped structs back via \`deserializeEnvelope\`.

Implement all five requirements below across \`src/core/*\` without modifying protected baseline files.

## Requirements

### REQ-1: Multi-Level Ancestor Prefix Accumulation & Suffix Composition (\`src/core/primary.mjs\`)
- \`TypeRegistry.register(typeName, { discriminatorValue, scalarFields = [], unwrapped = {} })\` registers struct definitions where \`unwrapped\` maps \`propName -> { targetType, prefix = "", suffix = "" }\`.
- When \`serializeEnvelope(registry, rootType, value, opts)\` flattens nested \`unwrapped\` objects across arbitrary depth (2, 3, 4+ levels):
  - Effective prefix accumulates **outer-to-inner**: \`accumulatedPrefix = parentPrefix + childPrefix\` (e.g., root \`billing_\` -> \`addr_\` -> \`geo_\` + field \`lat\` produces \`"billing_addr_geo_lat"\`).
  - Effective suffix accumulates **inner-to-outer**: \`accumulatedSuffix = childSuffix + parentSuffix\` (so key is \`accumulatedPrefix + fieldName + accumulatedSuffix\`).
  - If a nested unwrapped property value is \`null\` or \`undefined\`, omit all of its flattened fields (do not throw or emit partial discriminator keys for the absent sub-object).

### REQ-2: Polymorphic Discriminator Emission & Collision Guard (\`src/core/secondary.mjs\`)
- Each serialized struct with a \`discriminatorValue\` emits key \`accumulatedPrefix + "@type" + accumulatedSuffix\` set to \`discriminatorValue\` (or dynamic subtype if \`value["$type"]\` names a registered subtype of \`targetType\`).
- If any flattened scalar key or discriminator key collides with an already-emitted key in the output flat object, \`serializeEnvelope\` must throw \`DomainError("KEY_COLLISION")\` rather than silently overwriting!

### REQ-3: True Ancestor Cycle Detection vs Shared DAG Reference Allowance (\`src/core/graph.mjs\`)
- If \`value\` contains a cyclic ancestor reference (\`A -> B -> A\`), \`serializeEnvelope\` must throw \`DomainError("CYCLE_DETECTED")\`.
- However, the **same non-cyclic object instance** referenced along two sibling unwrapped branches (\`{ shipping: sharedAddr, billing: sharedAddr }\` with prefixes \`ship_\` and \`bill_\`) is a valid DAG (not a cycle!) and MUST serialize both \`ship_*\` and \`bill_*\` keys cleanly.

### REQ-4: Null vs Undefined Policy (\`src/core/primary.mjs\`)
- Scalar fields with value \`undefined\` are always omitted from the flat output.
- Scalar fields with value \`null\` are included as \`null\` by default, or omitted when \`opts?.nullPolicy === "omit"\`.

### REQ-5: Round-Trip Nested Deserialization (\`src/core/session.mjs\`)
- \`deserializeEnvelope(registry, rootType, flatObject)\` reconstructs the nested object hierarchy from \`flatObject\`:
  - Resolves dynamic registered subtypes via the level's \`accumulatedPrefix + "@type" + accumulatedSuffix\` discriminator value (throwing \`DomainError("UNKNOWN_DISCRIMINATOR")\` if an unrecognized discriminator value is present).
  - Rebuilds nested \`unwrapped\` child objects whenever at least one scalar or discriminator key for that nested subtree exists in \`flatObject\`, or sets the unwrapped property to \`null\` when zero keys for its subtree exist.

## Acceptance & Verification
- Run \`node --test\` and \`npm run typecheck\`.
`,
    headCorePrimary: [
      'export class TypeRegistry {',
      '  constructor() { this.types = new Map(); }',
      '  register(name, def) { this.types.set(name, def); }',
      '  get(name) { return this.types.get(name); }',
      '}',
      'export function serializeEnvelope(registry, rootType, value) {',
      '  const def = registry.get(rootType);',
      '  const out = {};',
      '  if (def?.discriminatorValue) out["@type"] = def.discriminatorValue;',
      '  for (const f of def?.scalarFields ?? []) {',
      '    if (value[f] !== undefined) out[f] = value[f];',
      '  }',
      '  for (const [prop, u] of Object.entries(def?.unwrapped ?? {})) {',
      '    const sub = value[prop];',
      '    if (!sub) continue;',
      '    const subDef = registry.get(u.targetType);',
      '    for (const sf of subDef?.scalarFields ?? []) {',
      '      out[(u.prefix ?? "") + sf] = sub[sf];',
      '    }',
      '  }',
      '  return out;',
      '}',
    ].join('\n') + '\n',
    headCoreSecondary: [
      'export function putGuardedKey(out, key, val) {',
      '  out[key] = val;',
      '}',
    ].join('\n') + '\n',
    headCoreGraph: [
      'export function checkVisited() { return false; }',
    ].join('\n') + '\n',
    headCoreSession: [
      'export function deserializeEnvelope(_registry, _rootType, flat) {',
      '  return { ...flat };',
      '}',
    ].join('\n') + '\n',
    baselineTest: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { TypeRegistry, serializeEnvelope } from "../src/index.mjs";',
      'test("baseline single-level prefix serialization", () => {',
      '  const reg = new TypeRegistry();',
      '  reg.register("Addr", { scalarFields: ["city"] });',
      '  reg.register("Order", { discriminatorValue: "order", scalarFields: ["id"], unwrapped: { ship: { targetType: "Addr", prefix: "ship_" } } });',
      '  const flat = serializeEnvelope(reg, "Order", { id: "o1", ship: { city: "NYC" } });',
      '  assert.equal(flat.ship_city, "NYC");',
      '});',
    ].join('\n') + '\n',
    referencePatch: {
      'src/core/secondary.mjs': [
        'import { DomainError } from "../support/errors.mjs";',
        'export function putGuardedKey(out, key, val) {',
        '  if (Object.hasOwn(out, key)) {',
        '    throw new DomainError("KEY_COLLISION", `Duplicate flattened key: ${key}`);',
        '  }',
        '  out[key] = val;',
        '}',
      ].join('\n') + '\n',
      'src/core/graph.mjs': [
        'import { DomainError } from "../support/errors.mjs";',
        'export function withAncestorGuard(activeSet, obj, fn) {',
        '  if (obj && typeof obj === "object") {',
        '    if (activeSet.has(obj)) throw new DomainError("CYCLE_DETECTED", "Cyclic object reference");',
        '    activeSet.add(obj);',
        '    try {',
        '      return fn();',
        '    } finally {',
        '      activeSet.delete(obj);',
        '    }',
        '  }',
        '  return fn();',
        '}',
      ].join('\n') + '\n',
      'src/core/primary.mjs': [
        'import { DomainError } from "../support/errors.mjs";',
        'import { putGuardedKey } from "./secondary.mjs";',
        'import { withAncestorGuard } from "./graph.mjs";',
        'export class TypeRegistry {',
        '  constructor() {',
        '    this.types = new Map();',
        '  }',
        '  register(name, def) {',
        '    this.types.set(name, {',
        '      name,',
        '      baseType: def.baseType ?? null,',
        '      discriminatorValue: def.discriminatorValue ?? null,',
        '      scalarFields: [...(def.scalarFields ?? [])],',
        '      unwrapped: { ...(def.unwrapped ?? {}) },',
        '    });',
        '  }',
        '  get(name) {',
        '    return this.types.get(name) ?? null;',
        '  }',
        '  isSubtypeOrSame(candidateName, targetName) {',
        '    let cur = this.get(candidateName);',
        '    while (cur) {',
        '      if (cur.name === targetName) return true;',
        '      cur = cur.baseType ? this.get(cur.baseType) : null;',
        '    }',
        '    return false;',
        '  }',
        '  resolveByDiscriminator(targetName, discValue) {',
        '    for (const def of this.types.values()) {',
        '      if (def.discriminatorValue === discValue && this.isSubtypeOrSame(def.name, targetName)) {',
        '        return def;',
        '      }',
        '    }',
        '    return null;',
        '  }',
        '}',
        'export function serializeEnvelope(registry, rootType, value, opts = {}) {',
        '  const out = {};',
        '  const activeAncestors = new Set();',
        '  const omitNull = opts?.nullPolicy === "omit";',
        '  function visit(targetType, obj, prefix, suffix) {',
        '    if (obj === null || obj === undefined) return;',
        '    withAncestorGuard(activeAncestors, obj, () => {',
        '      const actualTypeName = typeof obj.$type === "string" && registry.isSubtypeOrSame(obj.$type, targetType)',
        '        ? obj.$type',
        '        : targetType;',
        '      const def = registry.get(actualTypeName);',
        '      if (!def) throw new DomainError("UNKNOWN_TYPE", String(actualTypeName));',
        '      if (def.discriminatorValue) {',
        '        putGuardedKey(out, `${prefix}@type${suffix}`, def.discriminatorValue);',
        '      }',
        '      for (const f of def.scalarFields) {',
        '        const v = obj[f];',
        '        if (v === undefined) continue;',
        '        if (v === null && omitNull) continue;',
        '        putGuardedKey(out, `${prefix}${f}${suffix}`, v);',
        '      }',
        '      for (const [prop, u] of Object.entries(def.unwrapped)) {',
        '        const subVal = obj[prop];',
        '        if (subVal === null || subVal === undefined) continue;',
        '        const nextPrefix = `${prefix}${u.prefix ?? ""}`;',
        '        const nextSuffix = `${u.suffix ?? ""}${suffix}`;',
        '        visit(u.targetType, subVal, nextPrefix, nextSuffix);',
        '      }',
        '    });',
        '  }',
        '  visit(rootType, value, "", "");',
        '  return out;',
        '}',
      ].join('\n') + '\n',
      'src/core/session.mjs': [
        'import { DomainError } from "../support/errors.mjs";',
        'export function deserializeEnvelope(registry, rootType, flatObject = {}) {',
        '  function buildNode(targetType, prefix, suffix, isRoot) {',
        '    const discKey = `${prefix}@type${suffix}`;',
        '    let def = registry.get(targetType);',
        '    if (!def) throw new DomainError("UNKNOWN_TYPE", String(targetType));',
        '    let sawAnyKey = false;',
        '    if (Object.hasOwn(flatObject, discKey)) {',
        '      sawAnyKey = true;',
        '      const resolved = registry.resolveByDiscriminator(targetType, flatObject[discKey]);',
        '      if (!resolved) throw new DomainError("UNKNOWN_DISCRIMINATOR", String(flatObject[discKey]));',
        '      def = resolved;',
        '    }',
        '    const node = {};',
        '    if (def.name !== targetType) node.$type = def.name;',
        '    for (const f of def.scalarFields) {',
        '      const k = `${prefix}${f}${suffix}`;',
        '      if (Object.hasOwn(flatObject, k)) {',
        '        sawAnyKey = true;',
        '        node[f] = flatObject[k];',
        '      }',
        '    }',
        '    for (const [prop, u] of Object.entries(def.unwrapped)) {',
        '      const nextPrefix = `${prefix}${u.prefix ?? ""}`;',
        '      const nextSuffix = `${u.suffix ?? ""}${suffix}`;',
        '      const child = buildNode(u.targetType, nextPrefix, nextSuffix, false);',
        '      if (child !== null) {',
        '        sawAnyKey = true;',
        '        node[prop] = child;',
        '      } else {',
        '        node[prop] = null;',
        '      }',
        '    }',
        '    if (!isRoot && !sawAnyKey) return null;',
        '    return node;',
        '  }',
        '  return buildNode(rootType, "", "", true) ?? {};',
        '}',
      ].join('\n') + '\n',
    },
    async verifyHappySmoke(mod) {
      const reg = new mod.TypeRegistry();
      reg.register('Geo', { scalarFields: ['lat'] });
      reg.register('Root', { scalarFields: ['id'], unwrapped: { g: { targetType: 'Geo', prefix: 'g_' } } });
      assert.equal(mod.serializeEnvelope(reg, 'Root', { id: '1', g: { lat: 40 } }).g_lat, 40);
    },
    oracleClauses: [
      {
        id: 'REQ-1',
        async verify(mod) {
          const reg = new mod.TypeRegistry();
          reg.register('Geo', { scalarFields: ['lat'] });
          reg.register('Addr', { scalarFields: ['city'], unwrapped: { geo: { targetType: 'Geo', prefix: 'geo_', suffix: '_deg' } } });
          reg.register('Account', {
            scalarFields: ['id'],
            unwrapped: { billing: { targetType: 'Addr', prefix: 'bill_', suffix: '_v1' } },
          });
          const flat = mod.serializeEnvelope(reg, 'Account', {
            id: 'a1',
            billing: { city: 'Austin', geo: { lat: 30 } },
          });
          assert.equal(flat.bill_city_v1, 'Austin');
          assert.equal(flat.bill_geo_lat_deg_v1, 30);
        },
      },
      {
        id: 'REQ-2',
        async verify(mod) {
          const reg = new mod.TypeRegistry();
          reg.register('Child', { scalarFields: ['name'] });
          reg.register('Parent', {
            discriminatorValue: 'parent',
            scalarFields: ['c_name', '@type'],
            unwrapped: { child: { targetType: 'Child', prefix: 'c_' } },
          });
          assert.throws(
            () => mod.serializeEnvelope(reg, 'Parent', { c_name: 'x', child: { name: 'y' } }),
            (e) => e?.code === 'KEY_COLLISION',
          );
        },
      },
      {
        id: 'REQ-3',
        async verify(mod) {
          const reg = new mod.TypeRegistry();
          reg.register('Node', { scalarFields: ['v'], unwrapped: { next: { targetType: 'Node', prefix: 'n_' } } });
          const cyc = { v: 1 };
          cyc.next = cyc;
          assert.throws(() => mod.serializeEnvelope(reg, 'Node', cyc), (e) => e?.code === 'CYCLE_DETECTED');
          // Shared DAG sibling instance MUST succeed!
          const reg2 = new mod.TypeRegistry();
          reg2.register('Addr', { scalarFields: ['zip'] });
          reg2.register('Order', {
            scalarFields: [],
            unwrapped: {
              ship: { targetType: 'Addr', prefix: 'ship_' },
              bill: { targetType: 'Addr', prefix: 'bill_' },
            },
          });
          const shared = { zip: '10001' };
          const dag = mod.serializeEnvelope(reg2, 'Order', { ship: shared, bill: shared });
          assert.deepEqual(dag, { ship_zip: '10001', bill_zip: '10001' });
        },
      },
      {
        id: 'REQ-4',
        async verify(mod) {
          const reg = new mod.TypeRegistry();
          reg.register('Doc', { scalarFields: ['a', 'b', 'c'] });
          assert.deepEqual(mod.serializeEnvelope(reg, 'Doc', { a: null, b: undefined, c: 0 }), { a: null, c: 0 });
          assert.deepEqual(mod.serializeEnvelope(reg, 'Doc', { a: null, b: undefined, c: 0 }, { nullPolicy: 'omit' }), { c: 0 });
        },
      },
      {
        id: 'REQ-5',
        async verify(mod) {
          const reg = new mod.TypeRegistry();
          reg.register('Pay', { discriminatorValue: 'pay_base', scalarFields: ['amount'] });
          reg.register('CardPay', { baseType: 'Pay', discriminatorValue: 'card', scalarFields: ['amount', 'last4'] });
          reg.register('Checkout', {
            discriminatorValue: 'checkout',
            scalarFields: ['id'],
            unwrapped: {
              primary: { targetType: 'Pay', prefix: 'p_' },
              backup: { targetType: 'Pay', prefix: 'b_' },
            },
          });
          const flat = mod.serializeEnvelope(reg, 'Checkout', {
            id: 'ck1',
            primary: { $type: 'CardPay', amount: 50, last4: '4242' },
            backup: null,
          });
          const rebuilt = mod.deserializeEnvelope(reg, 'Checkout', flat);
          assert.equal(rebuilt.id, 'ck1');
          assert.equal(rebuilt.primary.$type, 'CardPay');
          assert.equal(rebuilt.primary.last4, '4242');
          assert.equal(rebuilt.backup, null);
          assert.throws(
            () => mod.deserializeEnvelope(reg, 'Checkout', { ...flat, 'p_@type': 'bogus' }),
            (e) => e?.code === 'UNKNOWN_DISCRIMINATOR',
          );
        },
      },
    ],
    buildMutants(ref) {
      return [
        // Mutant 1: Jackson single-prefix bug (`u.prefix` replaces instead of accumulating `prefix + u.prefix`)
        {
          ...ref,
          'src/core/primary.mjs': ref['src/core/primary.mjs'].replace(
            'const nextPrefix = `${prefix}${u.prefix ?? ""}`;',
            'const nextPrefix = `${u.prefix ?? ""}`;',
          ),
        },
        // Mutant 2: permanent visited set rejects valid shared DAG sibling references as cycles!
        {
          ...ref,
          'src/core/graph.mjs': ref['src/core/graph.mjs'].replace('activeSet.delete(obj);', ''),
        },
        // Mutant 3: silently overwrites colliding keys
        {
          ...ref,
          'src/core/secondary.mjs': 'export function putGuardedKey(out, key, val) { out[key] = val; }\n',
        },
      ];
    },
  }),

  // 5. SQLite-inspired: Arena-Backed Table Constraint Ownership Cleanup & Deferred Transaction Check
  build12FileBrownfieldTask({
    id: 'ob-arena-constraint-deferred-tx',
    title: 'Arena-Embedded vs Heap Constraint Ownership & Deferred Savepoint Constraint Engine',
    requiredExports: ['MemoryArena', 'ConstraintCatalog', 'TransactionalTable'],
    changelogLines: [
      'Added arena handle allocator and immediate unique/check constraints.',
      'Planned inline-embedded default name vs heap explicit name cleanup and DEFERRABLE INITIALLY DEFERRED enforcement.',
    ],
    typesDts: [
      'export declare class MemoryArena { constructor(); }',
      'export declare class ConstraintCatalog { constructor(arena: MemoryArena); }',
      'export declare class TransactionalTable { constructor(arena?: MemoryArena); }',
    ].join('\n'),
    specMarkdown: `# Arena-Embedded vs Heap Constraint Ownership & Deferred Savepoint Constraint Engine

## Overview
This brownfield repository models a SQLite-style table constraint catalog backed by an explicit handle allocator (\`MemoryArena\`) where double-freeing or freeing an embedded sub-handle throws \`DomainError("ARENA_INVALID_FREE")\`, and unreleased heap handles leak in \`arena.liveCount()\`.

Currently, \`ConstraintCatalog.addConstraint\` embeds unnamed default constraint labels inline inside the parent constraint block (no separate \`arena.alloc\` call) while \`dropConstraint\` unconditionally calls \`arena.free(entry.nameHandle)\` — crashing on unnamed constraints and leaking or double-freeing on table rollback! Furthermore, \`DEFERRABLE INITIALLY DEFERRED\` constraints are mistakenly checked immediately on row insert instead of at \`commit()\` (or \`setConstraintsMode("IMMEDIATE")\`).

Implement all five requirements below across \`src/core/*\` without modifying protected baseline files.

## Requirements

### REQ-1: Strict MemoryArena Ownership Accounting (\`src/core/primary.mjs\`)
- \`MemoryArena.alloc(tag, payload)\` allocates a unique heap handle \`{ id, tag, payload, embeddedIn: null }\` tracked in \`liveHandles\`.
- \`MemoryArena.embedSubslice(parentHandle, subPayload)\` returns an inline embedded descriptor \`{ id: \`\${parentHandle.id}:inline\`, embeddedIn: parentHandle.id, payload: subPayload }\` that is **not** a separate heap allocation (\`liveCount()\` does not increase).
- \`MemoryArena.free(handle)\`:
  - Throws \`DomainError("ARENA_EMBEDDED_FREE")\` if \`handle?.embeddedIn\` is non-null (embedded slices share their parent's lifetime and must never be freed separately!),
  - Throws \`DomainError("ARENA_DOUBLE_FREE")\` if \`handle\` is null/unknown or was already freed,
  - Otherwise removes \`handle.id\` from \`liveHandles\`.

### REQ-2: Paired Inline-Default vs Explicit-Heap Constraint Name Ownership (\`src/core/secondary.mjs\`)
- \`ConstraintCatalog.addConstraint({ name = null, kind, column, predicate, deferrable = false, initiallyDeferred = false })\`:
  - If \`initiallyDeferred === true\` while \`deferrable === false\`, throw \`DomainError("INVALID_DEFERRABLE_SPEC")\` without leaking any arena handle!
  - Allocates one parent block handle via \`arena.alloc("constraint_def", ...)\`.
  - When \`name\` is omitted or \`null\`, generates deterministic default label \`"auto_\${kind}_\${column}"\` stored via \`arena.embedSubslice(parentHandle, defaultLabel)\` (\`ownsNameHeap = false\`).
  - When an explicit non-empty string \`name\` is supplied (duplicate live constraint name throws \`DomainError("DUPLICATE_CONSTRAINT")\` without leaking handles!), allocates a separate heap handle \`arena.alloc("constraint_name", name.trim())\` (\`ownsNameHeap = true\`).
- \`ConstraintCatalog.dropConstraint(constraintName)\` and \`ConstraintCatalog.dropAll()\` must free \`nameHandle\` **if and only if** \`ownsNameHeap === true\`, then free \`parentHandle\`, leaving \`arena.liveCount() === 0\` after \`dropAll()\` with zero double-free or embedded-free errors.

### REQ-3: Immediate vs Deferred Constraint Timing (\`src/core/session.mjs\`)
- \`TransactionalTable\` supports \`kind: "UNIQUE"\` (non-null duplicate values in \`column\` across live rows; multiple \`null\` values are distinct per SQL semantics and permitted!) and \`kind: "CHECK"\` (\`predicate(row) === true\`).
- Inside \`begin()\` .. \`commit()\`:
  - Non-deferrable constraints (and deferrable constraints whose current transaction mode is \`"IMMEDIATE"\`) are enforced immediately on \`insert(row)\` / \`update(pk, patch)\`, throwing \`DomainError("CONSTRAINT_VIOLATION")\` and leaving the row unapplied.
  - Deferrable constraints whose effective mode is \`"DEFERRED"\` (\`deferrable: true, initiallyDeferred: true\`, or switched via \`setConstraintsMode(nameOrAll, "DEFERRED")\`) allow transient violations during \`insert\` / \`update\` (e.g. swapping two unique values across two updates!) and validate at \`commit()\`.
  - If \`commit()\` detects an unresolved deferred violation, \`commit()\` throws \`DomainError("CONSTRAINT_VIOLATION")\` **without ending the transaction** (matching SQLite/SQL savepoint recovery: the caller may either fix the rows and retry \`commit()\` or call \`rollback()\`!).

### REQ-4: \`SET CONSTRAINTS\` Mode Switching (\`src/core/session.mjs\`)
- \`setConstraintsMode(target, mode)\` (\`target\` is \`"ALL"\` or a specific constraint name; \`mode\` is \`"IMMEDIATE"\` or \`"DEFERRED"\`):
  - Switching a specific non-deferrable constraint to \`"DEFERRED"\` throws \`DomainError("NOT_DEFERRABLE")\` (\`target === "ALL"\` applies only to \`deferrable: true\` constraints).
  - Switching to \`"IMMEDIATE"\` immediately validates all currently violated rows for the affected constraint(s), throwing \`DomainError("CONSTRAINT_VIOLATION")\` (and keeping the previous mode if check fails!).

### REQ-5: DDL + DML Savepoint Rollback Without Arena Leaks (\`src/core/graph.mjs\` & \`src/core/session.mjs\`)
- \`savepoint(spName)\` and \`rollbackTo(spName)\` capture and restore **both** row state AND DDL \`addConstraint\` / \`dropConstraint\` changes made since \`spName\`, properly allocating/freeing heap arena handles so rolling back a transaction or savepoint that added both named and unnamed constraints leaves \`arena.liveCount()\` exact with zero leaked handles!

## Acceptance & Verification
- Run \`node --test\` and \`npm run typecheck\`.
`,
    headCorePrimary: [
      'import { DomainError } from "../support/errors.mjs";',
      'export class MemoryArena {',
      '  constructor() { this.seq = 0; this.live = new Map(); }',
      '  liveCount() { return this.live.size; }',
      '  alloc(tag, payload) {',
      '    const h = { id: `h_${++this.seq}`, tag, payload, embeddedIn: null };',
      '    this.live.set(h.id, h);',
      '    return h;',
      '  }',
      '  embedSubslice(parentHandle, payload) {',
      '    return { id: `${parentHandle.id}:inline`, embeddedIn: parentHandle.id, payload };',
      '  }',
      '  free(handle) {',
      '    if (handle?.embeddedIn) throw new DomainError("ARENA_EMBEDDED_FREE", handle.id);',
      '    if (!handle || !this.live.has(handle.id)) throw new DomainError("ARENA_DOUBLE_FREE", String(handle?.id));',
      '    this.live.delete(handle.id);',
      '  }',
      '}',
    ].join('\n') + '\n',
    headCoreSecondary: [
      'export class ConstraintCatalog {',
      '  constructor(arena) { this.arena = arena; this.entries = new Map(); }',
      '  addConstraint({ name = null, kind, column, predicate = null, deferrable = false, initiallyDeferred = false }) {',
      '    const parent = this.arena.alloc("constraint_def", { kind, column });',
      '    const label = name ?? `auto_${kind}_${column}`;',
      '    const nameHandle = name ? this.arena.alloc("constraint_name", label) : this.arena.embedSubslice(parent, label);',
      '    this.entries.set(label, { name: label, kind, column, predicate, deferrable, initiallyDeferred, parent, nameHandle });',
      '    return label;',
      '  }',
      '  dropConstraint(label) {',
      '    const e = this.entries.get(label);',
      '    if (!e) return;',
      '    this.arena.free(e.nameHandle);',
      '    this.arena.free(e.parent);',
      '    this.entries.delete(label);',
      '  }',
      '}',
    ].join('\n') + '\n',
    headCoreGraph: [
      'export function cloneRowsMap(rows) {',
      '  return new Map([...rows.entries()].map(([k, v]) => [k, { ...v }]));',
      '}',
    ].join('\n') + '\n',
    headCoreSession: [
      'import { MemoryArena } from "./primary.mjs";',
      'import { ConstraintCatalog } from "./secondary.mjs";',
      'import { DomainError } from "../support/errors.mjs";',
      'export class TransactionalTable {',
      '  constructor(arena = new MemoryArena()) {',
      '    this.arena = arena;',
      '    this.catalog = new ConstraintCatalog(arena);',
      '    this.rows = new Map();',
      '  }',
      '  addConstraint(spec) { return this.catalog.addConstraint(spec); }',
      '  dropConstraint(name) { return this.catalog.dropConstraint(name); }',
      '  begin() {}',
      '  insert(row) {',
      '    this.rows.set(row.id, { ...row });',
      '    for (const c of this.catalog.entries.values()) {',
      '      if (c.kind === "CHECK" && !c.predicate(row)) throw new DomainError("CONSTRAINT_VIOLATION", c.name);',
      '    }',
      '  }',
      '  commit() {}',
      '  rollback() {}',
      '}',
    ].join('\n') + '\n',
    baselineTest: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { MemoryArena, TransactionalTable } from "../src/index.mjs";',
      'test("baseline explicit named check constraint enforces predicate", () => {',
      '  const arena = new MemoryArena();',
      '  const tbl = new TransactionalTable(arena);',
      '  tbl.addConstraint({ name: "pos_age", kind: "CHECK", column: "age", predicate: (r) => r.age > 0 });',
      '  tbl.insert({ id: 1, age: 25 });',
      '  tbl.dropConstraint("pos_age");',
      '  assert.equal(arena.liveCount(), 0);',
      '});',
    ].join('\n') + '\n',
    referencePatch: {
      'src/core/secondary.mjs': [
        'import { DomainError } from "../support/errors.mjs";',
        'export class ConstraintCatalog {',
        '  constructor(arena) {',
        '    this.arena = arena;',
        '    this.entries = new Map();',
        '  }',
        '  addConstraint({ name = null, kind, column, predicate = null, deferrable = false, initiallyDeferred = false }) {',
        '    if (initiallyDeferred && !deferrable) {',
        '      throw new DomainError("INVALID_DEFERRABLE_SPEC", "initiallyDeferred requires deferrable: true");',
        '    }',
        '    const hasExplicit = typeof name === "string" && name.trim().length > 0;',
        '    const label = hasExplicit ? name.trim() : `auto_${kind}_${column}`;',
        '    if (this.entries.has(label)) {',
        '      throw new DomainError("DUPLICATE_CONSTRAINT", label);',
        '    }',
        '    const parent = this.arena.alloc("constraint_def", { kind, column, label });',
        '    const nameHandle = hasExplicit',
        '      ? this.arena.alloc("constraint_name", label)',
        '      : this.arena.embedSubslice(parent, label);',
        '    this.entries.set(label, {',
        '      name: label,',
        '      hasExplicit,',
        '      ownsNameHeap: hasExplicit,',
        '      kind,',
        '      column,',
        '      predicate,',
        '      deferrable: Boolean(deferrable),',
        '      initiallyDeferred: Boolean(initiallyDeferred),',
        '      parent,',
        '      nameHandle,',
        '    });',
        '    return label;',
        '  }',
        '  dropConstraint(label) {',
        '    const e = this.entries.get(label);',
        '    if (!e) throw new DomainError("UNKNOWN_CONSTRAINT", String(label));',
        '    if (e.ownsNameHeap) this.arena.free(e.nameHandle);',
        '    this.arena.free(e.parent);',
        '    this.entries.delete(label);',
        '  }',
        '  dropAll() {',
        '    for (const label of [...this.entries.keys()]) {',
        '      this.dropConstraint(label);',
        '    }',
        '  }',
        '  exportSpecs() {',
        '    return [...this.entries.values()].map((e) => ({',
        '      name: e.hasExplicit ? e.name : null,',
        '      resolvedName: e.name,',
        '      kind: e.kind,',
        '      column: e.column,',
        '      predicate: e.predicate,',
        '      deferrable: e.deferrable,',
        '      initiallyDeferred: e.initiallyDeferred,',
        '    }));',
        '  }',
        '  restoreSpecs(specs) {',
        '    this.dropAll();',
        '    for (const s of specs) {',
        '      this.addConstraint(s);',
        '    }',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/core/graph.mjs': [
        'export function cloneRowsMap(rows) {',
        '  return new Map([...rows.entries()].map(([k, v]) => [k, { ...v }]));',
        '}',
      ].join('\n') + '\n',
      'src/core/session.mjs': [
        'import { MemoryArena } from "./primary.mjs";',
        'import { ConstraintCatalog } from "./secondary.mjs";',
        'import { cloneRowsMap } from "./graph.mjs";',
        'import { DomainError } from "../support/errors.mjs";',
        'export class TransactionalTable {',
        '  constructor(arena = new MemoryArena()) {',
        '    this.arena = arena;',
        '    this.catalog = new ConstraintCatalog(arena);',
        '    this.rows = new Map();',
        '    this.inTx = false;',
        '    this.txBase = null;',
        '    this.modeOverrides = new Map();',
        '    this.savepoints = [];',
        '  }',
        '  effectiveMode(c) {',
        '    if (!c.deferrable) return "IMMEDIATE";',
        '    if (this.inTx && this.modeOverrides.has(c.name)) return this.modeOverrides.get(c.name);',
        '    return c.initiallyDeferred ? "DEFERRED" : "IMMEDIATE";',
        '  }',
        '  validateConstraintOnRows(c, rowsMap) {',
        '    if (c.kind === "UNIQUE") {',
        '      const seen = new Set();',
        '      for (const r of rowsMap.values()) {',
        '        const v = r[c.column];',
        '        if (v === null || v === undefined) continue;',
        '        if (seen.has(v)) throw new DomainError("CONSTRAINT_VIOLATION", c.name);',
        '        seen.add(v);',
        '      }',
        '    } else if (c.kind === "CHECK") {',
        '      for (const r of rowsMap.values()) {',
        '        if (!c.predicate(r)) throw new DomainError("CONSTRAINT_VIOLATION", c.name);',
        '      }',
        '    }',
        '  }',
        '  validateActiveImmediate(rowsMap) {',
        '    for (const c of this.catalog.entries.values()) {',
        '      if (!this.inTx || this.effectiveMode(c) === "IMMEDIATE") {',
        '        this.validateConstraintOnRows(c, rowsMap);',
        '      }',
        '    }',
        '  }',
        '  addConstraint(spec) {',
        '    const label = this.catalog.addConstraint(spec);',
        '    const entry = this.catalog.entries.get(label);',
        '    try {',
        '      if (!this.inTx || this.effectiveMode(entry) === "IMMEDIATE") {',
        '        this.validateConstraintOnRows(entry, this.rows);',
        '      }',
        '    } catch (err) {',
        '      this.catalog.dropConstraint(label);',
        '      throw err;',
        '    }',
        '    return label;',
        '  }',
        '  dropConstraint(name) {',
        '    this.catalog.dropConstraint(name);',
        '    this.modeOverrides.delete(name);',
        '  }',
        '  dropAllConstraints() {',
        '    this.catalog.dropAll();',
        '    this.modeOverrides.clear();',
        '  }',
        '  begin() {',
        '    if (this.inTx) throw new DomainError("TX_ALREADY_ACTIVE", "Transaction already active");',
        '    this.inTx = true;',
        '    this.modeOverrides.clear();',
        '    this.savepoints = [];',
        '    this.txBase = {',
        '      rows: cloneRowsMap(this.rows),',
        '      specs: this.catalog.exportSpecs(),',
        '    };',
        '  }',
        '  insert(row) {',
        '    if (this.rows.has(row.id)) throw new DomainError("PRIMARY_KEY_CONFLICT", String(row.id));',
        '    const next = cloneRowsMap(this.rows);',
        '    next.set(row.id, { ...row });',
        '    this.validateActiveImmediate(next);',
        '    this.rows = next;',
        '  }',
        '  update(id, patch) {',
        '    if (!this.rows.has(id)) throw new DomainError("ROW_NOT_FOUND", String(id));',
        '    const next = cloneRowsMap(this.rows);',
        '    next.set(id, { ...next.get(id), ...patch, id });',
        '    this.validateActiveImmediate(next);',
        '    this.rows = next;',
        '  }',
        '  setConstraintsMode(target, mode) {',
        '    if (mode !== "IMMEDIATE" && mode !== "DEFERRED") throw new DomainError("INVALID_MODE", String(mode));',
        '    let targets = [];',
        '    if (target === "ALL") {',
        '      targets = [...this.catalog.entries.values()].filter((c) => c.deferrable);',
        '    } else {',
        '      const c = this.catalog.entries.get(target);',
        '      if (!c) throw new DomainError("UNKNOWN_CONSTRAINT", String(target));',
        '      if (!c.deferrable && mode === "DEFERRED") throw new DomainError("NOT_DEFERRABLE", c.name);',
        '      targets = [c];',
        '    }',
        '    if (mode === "IMMEDIATE") {',
        '      for (const c of targets) this.validateConstraintOnRows(c, this.rows);',
        '    }',
        '    for (const c of targets) {',
        '      if (c.deferrable) this.modeOverrides.set(c.name, mode);',
        '    }',
        '  }',
        '  savepoint(name) {',
        '    if (!this.inTx) throw new DomainError("NO_ACTIVE_TX", "Savepoint requires transaction");',
        '    const snap = {',
        '      name,',
        '      rows: cloneRowsMap(this.rows),',
        '      specs: this.catalog.exportSpecs(),',
        '      modes: new Map(this.modeOverrides),',
        '    };',
        '    const idx = this.savepoints.findIndex((s) => s.name === name);',
        '    if (idx >= 0) this.savepoints[idx] = snap;',
        '    else this.savepoints.push(snap);',
        '  }',
        '  rollbackTo(name) {',
        '    if (!this.inTx) throw new DomainError("NO_ACTIVE_TX", "No active transaction");',
        '    const idx = this.savepoints.findIndex((s) => s.name === name);',
        '    if (idx < 0) throw new DomainError("UNKNOWN_SAVEPOINT", String(name));',
        '    const snap = this.savepoints[idx];',
        '    this.rows = cloneRowsMap(snap.rows);',
        '    this.catalog.restoreSpecs(snap.specs);',
        '    this.modeOverrides = new Map(snap.modes);',
        '    this.savepoints = this.savepoints.slice(0, idx + 1);',
        '  }',
        '  commit() {',
        '    if (!this.inTx) throw new DomainError("NO_ACTIVE_TX", "No active transaction");',
        '    for (const c of this.catalog.entries.values()) {',
        '      this.validateConstraintOnRows(c, this.rows);',
        '    }',
        '    this.inTx = false;',
        '    this.txBase = null;',
        '    this.modeOverrides.clear();',
        '    this.savepoints = [];',
        '  }',
        '  rollback() {',
        '    if (!this.inTx) throw new DomainError("NO_ACTIVE_TX", "No active transaction");',
        '    this.rows = cloneRowsMap(this.txBase.rows);',
        '    this.catalog.restoreSpecs(this.txBase.specs);',
        '    this.inTx = false;',
        '    this.txBase = null;',
        '    this.modeOverrides.clear();',
        '    this.savepoints = [];',
        '  }',
        '}',
      ].join('\n') + '\n',
    },
    async verifyHappySmoke(mod) {
      const tbl = new mod.TransactionalTable();
      const named = tbl.addConstraint({ name: 'u_email', kind: 'UNIQUE', column: 'email' });
      tbl.insert({ id: 1, email: 'a@b.com' });
      tbl.dropConstraint(named);
      assert.equal(tbl.arena.liveCount(), 0);
    },
    oracleClauses: [
      {
        id: 'REQ-1',
        async verify(mod) {
          const arena = new mod.MemoryArena();
          const p = arena.alloc('parent', {});
          const sub = arena.embedSubslice(p, 'inline');
          assert.equal(arena.liveCount(), 1);
          assert.throws(() => arena.free(sub), (e) => e?.code === 'ARENA_EMBEDDED_FREE');
          arena.free(p);
          assert.throws(() => arena.free(p), (e) => e?.code === 'ARENA_DOUBLE_FREE');
        },
      },
      {
        id: 'REQ-2',
        async verify(mod) {
          const arena = new mod.MemoryArena();
          const cat = new mod.ConstraintCatalog(arena);
          assert.throws(
            () => cat.addConstraint({ kind: 'UNIQUE', column: 'x', deferrable: false, initiallyDeferred: true }),
            (e) => e?.code === 'INVALID_DEFERRABLE_SPEC',
          );
          assert.equal(arena.liveCount(), 0);
          const auto = cat.addConstraint({ kind: 'UNIQUE', column: 'x' });
          assert.equal(arena.liveCount(), 1); // Only parent block!
          const named = cat.addConstraint({ name: 'explicit_u', kind: 'UNIQUE', column: 'y' });
          assert.equal(arena.liveCount(), 3); // 1 + (parent + name)
          cat.dropConstraint(auto);
          cat.dropConstraint(named);
          assert.equal(arena.liveCount(), 0);
        },
      },
      {
        id: 'REQ-3',
        async verify(mod) {
          const tbl = new mod.TransactionalTable();
          tbl.addConstraint({ name: 'u_slot', kind: 'UNIQUE', column: 'slot', deferrable: true, initiallyDeferred: true });
          tbl.insert({ id: 1, slot: 'A' });
          tbl.insert({ id: 2, slot: 'B' });
          tbl.insert({ id: 3, slot: null });
          tbl.insert({ id: 4, slot: null }); // Multiple SQL NULLs allowed!
          // Swap slots A <-> B inside deferred tx!
          tbl.begin();
          tbl.update(1, { slot: 'B' }); // Transient duplicate 'B'
          assert.throws(() => tbl.commit(), (e) => e?.code === 'CONSTRAINT_VIOLATION');
          // Transaction stays active after failed commit so caller can fix and commit!
          tbl.update(2, { slot: 'A' });
          tbl.commit();
          assert.equal(tbl.rows.get(1).slot, 'B');
          assert.equal(tbl.rows.get(2).slot, 'A');
        },
      },
      {
        id: 'REQ-4',
        async verify(mod) {
          const tbl = new mod.TransactionalTable();
          tbl.addConstraint({ name: 'strict_c', kind: 'CHECK', column: 'v', predicate: (r) => r.v > 0, deferrable: false });
          tbl.addConstraint({ name: 'def_u', kind: 'UNIQUE', column: 'k', deferrable: true, initiallyDeferred: true });
          tbl.begin();
          assert.throws(() => tbl.setConstraintsMode('strict_c', 'DEFERRED'), (e) => e?.code === 'NOT_DEFERRABLE');
          tbl.insert({ id: 1, v: 5, k: 'dup' });
          tbl.insert({ id: 2, v: 5, k: 'dup' });
          assert.throws(() => tbl.setConstraintsMode('def_u', 'IMMEDIATE'), (e) => e?.code === 'CONSTRAINT_VIOLATION');
          tbl.rollback();
        },
      },
      {
        id: 'REQ-5',
        async verify(mod) {
          const arena = new mod.MemoryArena();
          const tbl = new mod.TransactionalTable(arena);
          tbl.addConstraint({ name: 'base_u', kind: 'UNIQUE', column: 'code' });
          const baseLive = arena.liveCount();
          tbl.begin();
          tbl.savepoint('sp1');
          tbl.addConstraint({ kind: 'UNIQUE', column: 'temp_auto' }); // unnamed embedded
          tbl.addConstraint({ name: 'temp_named', kind: 'UNIQUE', column: 'temp_col' }); // heap named
          tbl.insert({ id: 1, code: 'X' });
          tbl.rollbackTo('sp1');
          assert.equal(arena.liveCount(), baseLive);
          assert.equal(tbl.rows.size, 0);
          tbl.rollback();
          assert.equal(arena.liveCount(), baseLive);
        },
      },
    ],
    buildMutants(ref) {
      return [
        // Mutant 1: SQLite embedded-name free crash
        {
          ...ref,
          'src/core/secondary.mjs': ref['src/core/secondary.mjs'].replace(
            'if (e.ownsNameHeap) this.arena.free(e.nameHandle);',
            'this.arena.free(e.nameHandle);',
          ),
        },
        // Mutant 2: UNIQUE rejects multiple NULLs
        {
          ...ref,
          'src/core/session.mjs': ref['src/core/session.mjs'].replace(
            'if (v === null || v === undefined) continue;',
            'if (v === undefined) continue;',
          ),
        },
        // Mutant 3: failed commit aborts transaction prematurely instead of allowing fix+retry
        {
          ...ref,
          'src/core/session.mjs': ref['src/core/session.mjs'].replace(
            'for (const c of this.catalog.entries.values()) {\n      this.validateConstraintOnRows(c, this.rows);\n    }',
            'try { for (const c of this.catalog.entries.values()) this.validateConstraintOnRows(c, this.rows); } catch (e) { this.inTx = false; throw e; }',
          ),
        },
      ];
    },
  }),
];
