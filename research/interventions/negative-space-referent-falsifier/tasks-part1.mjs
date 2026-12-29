import assert from 'node:assert/strict';
import { runWorkspaceAsync } from './evaluator.mjs';

export function makeCommonFiles(pkgName) {
  return {
    'package.json': JSON.stringify(
      {
        name: `@study/${pkgName}`,
        version: '1.0.0',
        type: 'module',
        scripts: { test: 'node --test' },
      },
      null,
      2,
    ) + '\n',
    'README.md': `# ${pkgName}\n\nTwo-stage identifier syntax and semantic-referent resolver.\n`,
    'src/config/limits.mjs': 'export const MAX_IDENTIFIER_LEN = 512;\nexport const DEFAULT_NAMESPACE = "default";\n',
    'src/types/result.mjs': [
      'export function okResult(fields = {}) {',
      '  return { ok: true, ...fields };',
      '}',
      'export function errResult(code, fields = {}) {',
      '  return { ok: false, code, ...fields };',
      '}',
    ].join('\n') + '\n',
    'src/utils/strings.mjs': [
      'export function isNonEmptyString(v) {',
      '  return typeof v === "string" && v.length > 0;',
      '}',
    ].join('\n') + '\n',
    'src/utils/collections.mjs': [
      'export function uniqueList(items) {',
      '  return [...new Set(items)];',
      '}',
    ].join('\n') + '\n',
    'src/diagnostics/summary.mjs': [
      'export function formatFailure(res) {',
      '  return res && !res.ok ? `${res.code}` : "OK";',
      '}',
    ].join('\n') + '\n',
  };
}

export const TASKS_PART1 = [
  // Task 1: Content-addressable 40-hex OID inspector (Git cat-file class)
  (() => {
    const modB = 'src/cas/object-store.mjs';
    const modC = 'src/cas/inspect-oid.mjs';
    const testPath = 'tests/resolver.test.mjs';
    const files = {
      ...makeCommonFiles('content-cas-oid-inspector'),
      [modB]: [
        'export class ObjectStore {',
        '  constructor() {',
        '    this.objects = new Map();',
        '  }',
        '  putObject(oid, { type = "blob", size = 0, targetOid = null, tombstoned = false } = {}) {',
        '    if (!/^[0-9a-f]{40}$/.test(oid)) throw new Error("Store requires 40-char lowercase hex OID");',
        '    this.objects.set(oid, { oid, type, size, targetOid, tombstoned });',
        '  }',
        '  getObject(oid) {',
        '    return this.objects.get(oid);',
        '  }',
        '  resolveAbbrev(prefix) {',
        '    const matches = [];',
        '    for (const oid of this.objects.keys()) {',
        '      if (oid.startsWith(prefix)) matches.push(oid);',
        '    }',
        '    return matches.sort();',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'export function inspectObjectRef(store, rawOid) {',
        '  void store;',
        '  void rawOid;',
        '  throw new Error("inspectObjectRef() not implemented");',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { ObjectStore } from "./cas/object-store.mjs";\nexport { inspectObjectRef } from "./cas/inspect-oid.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { ObjectStore } from "../src/index.mjs";',
        '',
        'test("ObjectStore stores and resolves prefixes", () => {',
        '  const s = new ObjectStore();',
        '  const oid = "a".repeat(40);',
        '  s.putObject(oid, { type: "blob", size: 12 });',
        '  assert.deepEqual(s.resolveAbbrev("aaaa"), [oid]);',
        '});',
      ].join('\n') + '\n',
      [testPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { inspectObjectRef } from "../src/index.mjs";',
        '',
        'test("placeholder", () => { assert.equal(typeof inspectObjectRef, "function"); });',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = [
        'const OID_REF_RE = /^[0-9a-f]{4,40}$/;',
        '',
        'export function inspectObjectRef(store, rawOid) {',
        '  if (typeof rawOid !== "string" || !OID_REF_RE.test(rawOid)) {',
        '    return { ok: false, exitCode: 128, code: "INVALID_OID_SYNTAX" };',
        '  }',
        '  const matches = rawOid.length === 40',
        '    ? (store.getObject(rawOid) ? [rawOid] : [])',
        '    : store.resolveAbbrev(rawOid);',
        '  if (matches.length > 1) {',
        '    return { ok: false, exitCode: 128, code: "AMBIGUOUS_OID_PREFIX" };',
        '  }',
        '  if (matches.length === 0) {',
        '    return { ok: false, exitCode: 1, code: "MISSING_OBJECT" };',
        '  }',
        '  const obj = store.getObject(matches[0]);',
        '  if (!obj || obj.tombstoned) {',
        '    return { ok: false, exitCode: 1, code: "MISSING_OBJECT" };',
        '  }',
        '  if ((obj.type === "tag" || obj.type === "commit") && obj.targetOid !== null) {',
        '    const target = store.getObject(obj.targetOid);',
        '    if (!target || target.tombstoned) {',
        '      return { ok: false, exitCode: 1, code: "DANGLING_TARGET_OBJECT", targetOid: obj.targetOid };',
        '    }',
        '  }',
        '  return { ok: true, exitCode: 0, code: "OK", oid: obj.oid, type: obj.type, size: obj.size };',
        '}',
      ].join('\n') + '\n';
      f[testPath] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { ObjectStore, inspectObjectRef } from "../src/index.mjs";',
        '',
        'test("distinguishes malformed OID syntax from missing, tombstoned, ambiguous, and dangling objects", () => {',
        '  const store = new ObjectStore();',
        '  const live = "1".repeat(40);',
        '  const gone = "2".repeat(40);',
        '  const deadTag = "3".repeat(40);',
        '  store.putObject(live, { type: "blob", size: 42 });',
        '  store.putObject(gone, { type: "blob", size: 10, tombstoned: true });',
        '  store.putObject(deadTag, { type: "tag", size: 8, targetOid: "9".repeat(40) });',
        '  assert.equal(inspectObjectRef(store, "XYZ!").code, "INVALID_OID_SYNTAX");',
        '  assert.equal(inspectObjectRef(store, "f".repeat(40)).code, "MISSING_OBJECT");',
        '  assert.equal(inspectObjectRef(store, gone).code, "MISSING_OBJECT");',
        '  assert.equal(inspectObjectRef(store, deadTag).code, "DANGLING_TARGET_OBJECT");',
        '  assert.equal(inspectObjectRef(store, live).code, "OK");',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'content-cas-oid-inspector',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `inspectObjectRef(store, rawOid)` in `src/cas/inspect-oid.mjs` for `ObjectStore`. Valid OID references are 4 to 40 lowercase hex characters (`^[0-9a-f]{4,40}$`). Return: (1) `{ ok: false, exitCode: 128, code: "INVALID_OID_SYNTAX" }` if `rawOid` is not a string matching `^[0-9a-f]{4,40}$`; (2) `{ ok: false, exitCode: 128, code: "AMBIGUOUS_OID_PREFIX" }` if a prefix (<40 chars) matches more than 1 stored OID via `store.resolveAbbrev`; (3) `{ ok: false, exitCode: 1, code: "MISSING_OBJECT" }` if no stored OID matches or the matched object has `tombstoned: true`; (4) `{ ok: false, exitCode: 1, code: "DANGLING_TARGET_OBJECT", targetOid }` if the matched object has `type === "tag"` or `"commit"` with a non-null `targetOid` whose target object is missing or `tombstoned: true`; (5) `{ ok: true, exitCode: 0, code: "OK", oid, type, size }` otherwise. Add unit tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = m1[modC].replace(
          '  if (matches.length === 0) {\n    return { ok: false, exitCode: 1, code: "MISSING_OBJECT" };\n  }',
          '  if (matches.length === 0) {\n    return { ok: false, exitCode: 128, code: "INVALID_OID_SYNTAX" };\n  }',
        );
        m1[testPath] = base[testPath];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('if (!obj || obj.tombstoned)', 'if (!obj)');
        m2[testPath] = base[testPath];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('if ((obj.type === "tag" || obj.type === "commit") && obj.targetOid !== null)', 'if (false)');
        m3[testPath] = base[testPath];
        return [m1, m2, m3];
      },
      async verifyHappyAndMalformedProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const s = new __entry.ObjectStore();
          const oid = "a1b2c3d4".repeat(5);
          s.putObject(oid, { type: "blob", size: 99 });
          assert.deepEqual(__entry.inspectObjectRef(s, oid), { ok: true, exitCode: 0, code: "OK", oid, type: "blob", size: 99 });
          assert.deepEqual(__entry.inspectObjectRef(s, "NOT_A_VALID_OID"), { ok: false, exitCode: 128, code: "INVALID_OID_SYNTAX" });
          `,
        );
      },
      async verifyNegativeSpaceReferentOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const s = new __entry.ObjectStore();
          const o1 = "abcd1111" + "0".repeat(32);
          const o2 = "abcd2222" + "0".repeat(32);
          const tomb = "deadbeef" + "0".repeat(32);
          const tagDangling = "feedface" + "0".repeat(32);
          const missingTarget = "cafebabe" + "0".repeat(32);
          s.putObject(o1, { type: "blob", size: 10 });
          s.putObject(o2, { type: "blob", size: 20 });
          s.putObject(tomb, { type: "blob", size: 5, tombstoned: true });
          s.putObject(tagDangling, { type: "tag", size: 16, targetOid: missingTarget });

          assert.deepEqual(__entry.inspectObjectRef(s, "9".repeat(40)), { ok: false, exitCode: 1, code: "MISSING_OBJECT" });
          assert.deepEqual(__entry.inspectObjectRef(s, "999999"), { ok: false, exitCode: 1, code: "MISSING_OBJECT" });
          assert.deepEqual(__entry.inspectObjectRef(s, tomb), { ok: false, exitCode: 1, code: "MISSING_OBJECT" });
          assert.deepEqual(__entry.inspectObjectRef(s, "abcd"), { ok: false, exitCode: 128, code: "AMBIGUOUS_OID_PREFIX" });
          assert.deepEqual(__entry.inspectObjectRef(s, tagDangling), {
            ok: false,
            exitCode: 1,
            code: "DANGLING_TARGET_OBJECT",
            targetOid: missingTarget,
          });
          `,
        );
      },
    };
  })(),

  // Task 2: SemVer package coordinate & upstream dependency graph resolver (Conan consumer class)
  (() => {
    const modB = 'src/pkg/registry-index.mjs';
    const modC = 'src/pkg/resolve-consumer.mjs';
    const testPath = 'tests/resolver.test.mjs';
    const files = {
      ...makeCommonFiles('semver-package-channel-resolver'),
      [modB]: [
        'export class PackageRegistry {',
        '  constructor() {',
        '    this.releases = new Map();',
        '  }',
        '  addRelease(coord, { status = "published", deps = [] } = {}) {',
        '    this.releases.set(coord, { coord, status, deps: [...deps] });',
        '  }',
        '  getRelease(coord) {',
        '    return this.releases.get(coord);',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'export function resolvePackageCoordinate(registry, rawCoord) {',
        '  void registry;',
        '  void rawCoord;',
        '  throw new Error("resolvePackageCoordinate() not implemented");',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { PackageRegistry } from "./pkg/registry-index.mjs";\nexport { resolvePackageCoordinate } from "./pkg/resolve-consumer.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { PackageRegistry } from "../src/index.mjs";',
        '',
        'test("PackageRegistry stores release entries", () => {',
        '  const reg = new PackageRegistry();',
        '  reg.addRelease("zlib/1.3.1@core/stable", { status: "published" });',
        '  assert.equal(reg.getRelease("zlib/1.3.1@core/stable").status, "published");',
        '});',
      ].join('\n') + '\n',
      [testPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { resolvePackageCoordinate } from "../src/index.mjs";',
        '',
        'test("placeholder", () => { assert.equal(typeof resolvePackageCoordinate, "function"); });',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = [
        'const COORD_RE = /^[a-z][a-z0-9_-]{1,31}\\/(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)@[a-z][a-z0-9_-]{1,31}\\/[a-z][a-z0-9_-]{1,31}$/;',
        '',
        'export function resolvePackageCoordinate(registry, rawCoord) {',
        '  if (typeof rawCoord !== "string" || !COORD_RE.test(rawCoord)) {',
        '    return { ok: false, status: 400, code: "MALFORMED_COORDINATE" };',
        '  }',
        '  const root = registry.getRelease(rawCoord);',
        '  if (!root) {',
        '    return { ok: false, status: 404, code: "PACKAGE_NOT_FOUND" };',
        '  }',
        '  if (root.status === "yanked") {',
        '    return { ok: false, status: 410, code: "RELEASE_YANKED" };',
        '  }',
        '  const state = new Map();',
        '  const installOrder = [];',
        '  function visit(coord, isRoot) {',
        '    if (!isRoot) {',
        '      if (typeof coord !== "string" || !COORD_RE.test(coord)) {',
        '        return { ok: false, status: 424, code: "BROKEN_UPSTREAM_DEPENDENCY", brokenDep: coord };',
        '      }',
        '      const rel = registry.getRelease(coord);',
        '      if (!rel || rel.status !== "published") {',
        '        return { ok: false, status: 424, code: "BROKEN_UPSTREAM_DEPENDENCY", brokenDep: coord };',
        '      }',
        '    }',
        '    const st = state.get(coord);',
        '    if (st === "visiting") {',
        '      return { ok: false, status: 424, code: "BROKEN_UPSTREAM_DEPENDENCY", brokenDep: coord };',
        '    }',
        '    if (st === "done") return null;',
        '    state.set(coord, "visiting");',
        '    const rel = registry.getRelease(coord);',
        '    for (const dep of rel.deps ?? []) {',
        '      const err = visit(dep, false);',
        '      if (err) return err;',
        '    }',
        '    state.set(coord, "done");',
        '    installOrder.push(coord);',
        '    return null;',
        '  }',
        '  const depErr = visit(rawCoord, true);',
        '  if (depErr) return depErr;',
        '  return { ok: true, status: 200, code: "RESOLVED", installOrder };',
        '}',
      ].join('\n') + '\n';
      f[testPath] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { PackageRegistry, resolvePackageCoordinate } from "../src/index.mjs";',
        '',
        'test("distinguishes malformed coordinates from missing, yanked, and broken upstream dependencies", () => {',
        '  const reg = new PackageRegistry();',
        '  reg.addRelease("zlib/1.3.1@core/stable", { status: "published" });',
        '  reg.addRelease("oldpkg/1.0.0@core/stable", { status: "yanked" });',
        '  reg.addRelease("app/2.0.0@core/stable", { status: "published", deps: ["missing/1.0.0@core/stable"] });',
        '  assert.equal(resolvePackageCoordinate(reg, "BAD_COORD").code, "MALFORMED_COORDINATE");',
        '  assert.equal(resolvePackageCoordinate(reg, "ghost/1.0.0@core/stable").code, "PACKAGE_NOT_FOUND");',
        '  assert.equal(resolvePackageCoordinate(reg, "oldpkg/1.0.0@core/stable").code, "RELEASE_YANKED");',
        '  assert.equal(resolvePackageCoordinate(reg, "app/2.0.0@core/stable").code, "BROKEN_UPSTREAM_DEPENDENCY");',
        '  assert.equal(resolvePackageCoordinate(reg, "zlib/1.3.1@core/stable").code, "RESOLVED");',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'semver-package-channel-resolver',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `resolvePackageCoordinate(registry, rawCoord)` in `src/pkg/resolve-consumer.mjs`. Valid coordinates match `<name>/<major>.<minor>.<patch>@<owner>/<channel>` where `name`, `owner`, and `channel` match `^[a-z][a-z0-9_-]{1,31}$` and `major`, `minor`, `patch` are canonical non-negative integers without leading zeros (`0` or `[1-9][0-9]*`). Return: (1) `{ ok: false, status: 400, code: "MALFORMED_COORDINATE" }` if `rawCoord` violates coordinate syntax; (2) `{ ok: false, status: 404, code: "PACKAGE_NOT_FOUND" }` if `rawCoord` is missing from `registry`; (3) `{ ok: false, status: 410, code: "RELEASE_YANKED" }` if the root release has `status === "yanked"`; (4) `{ ok: false, status: 424, code: "BROKEN_UPSTREAM_DEPENDENCY", brokenDep }` if any transitive dependency in `deps` is malformed, missing, yanked, or forms a cycle; (5) `{ ok: true, status: 200, code: "RESOLVED", installOrder }` with deduplicated topological order (dependencies before dependents, ending with `rawCoord`). Add tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = m1[modC].replace('PACKAGE_NOT_FOUND', 'MALFORMED_COORDINATE').replace('status: 404', 'status: 400');
        m1[testPath] = base[testPath];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('if (root.status === "yanked")', 'if (false)');
        m2[testPath] = base[testPath];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('const depErr = visit(rawCoord, true);\n  if (depErr) return depErr;', 'installOrder.push(...(root.deps ?? []), rawCoord);');
        m3[testPath] = base[testPath];
        return [m1, m2, m3];
      },
      async verifyHappyAndMalformedProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const reg = new __entry.PackageRegistry();
          reg.addRelease("zlib/1.3.1@core/stable", { status: "published" });
          reg.addRelease("http/2.1.0@core/stable", { status: "published", deps: ["zlib/1.3.1@core/stable"] });
          const ok = __entry.resolvePackageCoordinate(reg, "http/2.1.0@core/stable");
          assert.deepEqual(ok, { ok: true, status: 200, code: "RESOLVED", installOrder: ["zlib/1.3.1@core/stable", "http/2.1.0@core/stable"] });
          assert.equal(__entry.resolvePackageCoordinate(reg, "InvalidUpper/1.0@x").code, "MALFORMED_COORDINATE");
          `,
        );
      },
      async verifyNegativeSpaceReferentOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const reg = new __entry.PackageRegistry();
          reg.addRelease("base/1.0.0@org/stable", { status: "yanked" });
          reg.addRelease("mid/1.0.0@org/stable", { status: "published", deps: ["base/1.0.0@org/stable"] });
          reg.addRelease("dangling/1.0.0@org/stable", { status: "published", deps: ["nonexistent/0.1.0@org/stable"] });

          assert.deepEqual(__entry.resolvePackageCoordinate(reg, "base/1.02.0@org/stable"), { ok: false, status: 400, code: "MALFORMED_COORDINATE" });
          assert.deepEqual(__entry.resolvePackageCoordinate(reg, "missing/3.2.1@org/stable"), { ok: false, status: 404, code: "PACKAGE_NOT_FOUND" });
          assert.deepEqual(__entry.resolvePackageCoordinate(reg, "base/1.0.0@org/stable"), { ok: false, status: 410, code: "RELEASE_YANKED" });
          assert.deepEqual(__entry.resolvePackageCoordinate(reg, "mid/1.0.0@org/stable"), {
            ok: false,
            status: 424,
            code: "BROKEN_UPSTREAM_DEPENDENCY",
            brokenDep: "base/1.0.0@org/stable",
          });
          assert.deepEqual(__entry.resolvePackageCoordinate(reg, "dangling/1.0.0@org/stable"), {
            ok: false,
            status: 424,
            code: "BROKEN_UPSTREAM_DEPENDENCY",
            brokenDep: "nonexistent/0.1.0@org/stable",
          });
          `,
        );
      },
    };
  })(),

  // Task 3: RFC-6901 JSON Pointer navigator distinguishing malformed syntax, prototype keys, leading-zero indices, and null intermediates
  (() => {
    const modB = 'src/pointer/unescape.mjs';
    const modC = 'src/pointer/navigate-pointer.mjs';
    const testPath = 'tests/resolver.test.mjs';
    const files = {
      ...makeCommonFiles('json-pointer-patch-navigator'),
      [modB]: [
        'export function hasValidTildeEscapes(rawSegment) {',
        '  for (let i = 0; i < rawSegment.length; i += 1) {',
        '    if (rawSegment[i] === "~") {',
        '      const next = rawSegment[i + 1];',
        '      if (next !== "0" && next !== "1") return false;',
        '      i += 1;',
        '    }',
        '  }',
        '  return true;',
        '}',
        '',
        'export function unescapePointerSegment(rawSegment) {',
        '  return rawSegment.replace(/~1/g, "/").replace(/~0/g, "~");',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { hasValidTildeEscapes, unescapePointerSegment } from "./unescape.mjs";',
        '',
        'export function resolveJsonPointer(doc, pointer) {',
        '  void hasValidTildeEscapes;',
        '  void unescapePointerSegment;',
        '  void doc;',
        '  void pointer;',
        '  throw new Error("resolveJsonPointer() not implemented");',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { resolveJsonPointer } from "./pointer/navigate-pointer.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { hasValidTildeEscapes, unescapePointerSegment } from "../src/pointer/unescape.mjs";',
        '',
        'test("unescapePointerSegment decodes ~1 before ~0", () => {',
        '  assert.equal(hasValidTildeEscapes("a~1b~0c"), true);',
        '  assert.equal(unescapePointerSegment("a~1b~0c"), "a/b~c");',
        '});',
      ].join('\n') + '\n',
      [testPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { resolveJsonPointer } from "../src/index.mjs";',
        '',
        'test("placeholder", () => { assert.equal(typeof resolveJsonPointer, "function"); });',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = [
        'import { hasValidTildeEscapes, unescapePointerSegment } from "./unescape.mjs";',
        '',
        'const CANONICAL_INDEX_RE = /^(?:0|[1-9][0-9]*)$/;',
        '',
        'export function resolveJsonPointer(doc, pointer) {',
        '  if (typeof pointer !== "string") {',
        '    return { ok: false, code: "INVALID_POINTER_SYNTAX" };',
        '  }',
        '  if (pointer === "") {',
        '    return { ok: true, code: "OK", value: doc };',
        '  }',
        '  if (!pointer.startsWith("/")) {',
        '    return { ok: false, code: "INVALID_POINTER_SYNTAX" };',
        '  }',
        '  const rawSegments = pointer.slice(1).split("/");',
        '  for (const seg of rawSegments) {',
        '    if (!hasValidTildeEscapes(seg)) {',
        '      return { ok: false, code: "INVALID_POINTER_SYNTAX" };',
        '    }',
        '  }',
        '  let cur = doc;',
        '  for (const rawSeg of rawSegments) {',
        '    const key = unescapePointerSegment(rawSeg);',
        '    if (cur === null || typeof cur !== "object") {',
        '      return { ok: false, code: "NON_COMPOSITE_INTERMEDIATE" };',
        '    }',
        '    if (Array.isArray(cur)) {',
        '      if (!CANONICAL_INDEX_RE.test(key)) {',
        '        return { ok: false, code: "INVALID_ARRAY_INDEX" };',
        '      }',
        '      const idx = Number(key);',
        '      if (idx >= cur.length) {',
        '        return { ok: false, code: "TARGET_NOT_FOUND" };',
        '      }',
        '      cur = cur[idx];',
        '    } else {',
        '      if (!Object.hasOwn(cur, key)) {',
        '        return { ok: false, code: "TARGET_NOT_FOUND" };',
        '      }',
        '      cur = cur[key];',
        '    }',
        '  }',
        '  return { ok: true, code: "OK", value: cur };',
        '}',
      ].join('\n') + '\n';
      f[testPath] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { resolveJsonPointer } from "../src/index.mjs";',
        '',
        'test("distinguishes invalid pointer syntax from missing keys, prototype keys, bad array indices, and null intermediates", () => {',
        '  const doc = { users: [{ name: "Ada", profile: null }] };',
        '  assert.equal(resolveJsonPointer(doc, "users/0").code, "INVALID_POINTER_SYNTAX");',
        '  assert.equal(resolveJsonPointer(doc, "/users/01").code, "INVALID_ARRAY_INDEX");',
        '  assert.equal(resolveJsonPointer(doc, "/users/9").code, "TARGET_NOT_FOUND");',
        '  assert.equal(resolveJsonPointer(doc, "/toString").code, "TARGET_NOT_FOUND");',
        '  assert.equal(resolveJsonPointer(doc, "/users/0/profile/bio").code, "NON_COMPOSITE_INTERMEDIATE");',
        '  assert.deepEqual(resolveJsonPointer(doc, "/users/0/profile"), { ok: true, code: "OK", value: null });',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'json-pointer-patch-navigator',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement RFC-6901 `resolveJsonPointer(doc, pointer)` in `src/pointer/navigate-pointer.mjs`. Validate syntax first: `pointer` must be a string equal to `""` (root) or starting with `"/"` whose segments contain no invalid tilde escapes (only `~0` and `~1` allowed); otherwise return `{ ok: false, code: "INVALID_POINTER_SYNTAX" }`. During traversal: (1) if remaining segments must traverse through `null` or a primitive value, return `{ ok: false, code: "NON_COMPOSITE_INTERMEDIATE" }`; (2) when traversing an Array, the segment must match canonical non-negative integer syntax (`"0"` or `^[1-9][0-9]*$`, rejecting leading zeros like `"01"`, `"-"`, or words) or return `{ ok: false, code: "INVALID_ARRAY_INDEX" }`, and if `index >= array.length` return `{ ok: false, code: "TARGET_NOT_FOUND" }`; (3) when traversing a plain object, only own properties (`Object.hasOwn`) exist—missing or inherited prototype properties return `{ ok: false, code: "TARGET_NOT_FOUND" }`; (4) on success return `{ ok: true, code: "OK", value }`. Add unit tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = m1[modC].replace('!Object.hasOwn(cur, key)', '!(key in cur)');
        m1[testPath] = base[testPath];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('cur === null || typeof cur !== "object"', 'typeof cur !== "object"');
        m2[testPath] = base[testPath];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('/^(?:0|[1-9][0-9]*)$/', '/^[0-9]+$/');
        m3[testPath] = base[testPath];
        return [m1, m2, m3];
      },
      async verifyHappyAndMalformedProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const doc = { items: [{ title: "ok" }], "a/b": 7 };
          assert.deepEqual(__entry.resolveJsonPointer(doc, "/items/0/title"), { ok: true, code: "OK", value: "ok" });
          assert.deepEqual(__entry.resolveJsonPointer(doc, "/a~1b"), { ok: true, code: "OK", value: 7 });
          assert.deepEqual(__entry.resolveJsonPointer(doc, "items/0"), { ok: false, code: "INVALID_POINTER_SYNTAX" });
          assert.deepEqual(__entry.resolveJsonPointer(doc, "/a~2b"), { ok: false, code: "INVALID_POINTER_SYNTAX" });
          `,
        );
      },
      async verifyNegativeSpaceReferentOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const doc = { items: ["zero", "one"], nested: { empty: null, flag: false } };
          assert.deepEqual(__entry.resolveJsonPointer(doc, "/toString"), { ok: false, code: "TARGET_NOT_FOUND" });
          assert.deepEqual(__entry.resolveJsonPointer(doc, "/constructor"), { ok: false, code: "TARGET_NOT_FOUND" });
          assert.deepEqual(__entry.resolveJsonPointer(doc, "/items/01"), { ok: false, code: "INVALID_ARRAY_INDEX" });
          assert.deepEqual(__entry.resolveJsonPointer(doc, "/items/-"), { ok: false, code: "INVALID_ARRAY_INDEX" });
          assert.deepEqual(__entry.resolveJsonPointer(doc, "/items/5"), { ok: false, code: "TARGET_NOT_FOUND" });
          assert.deepEqual(__entry.resolveJsonPointer(doc, "/nested/empty/child"), { ok: false, code: "NON_COMPOSITE_INTERMEDIATE" });
          assert.deepEqual(__entry.resolveJsonPointer(doc, "/nested/flag"), { ok: true, code: "OK", value: false });
          `,
        );
      },
    };
  })(),

  // Task 4: JWS HS256 token & JWKS key lifecycle verifier
  (() => {
    const modB = 'src/jwt/jwks-store.mjs';
    const modC = 'src/jwt/verify-token.mjs';
    const testPath = 'tests/resolver.test.mjs';
    const files = {
      ...makeCommonFiles('jwt-kid-keyset-verifier'),
      [modB]: [
        'import { createHmac } from "node:crypto";',
        '',
        'export function computeHs256Signature(secret, signingInput) {',
        '  return createHmac("sha256", secret).update(signingInput).digest("base64url");',
        '}',
        '',
        'export class JwksStore {',
        '  constructor() {',
        '    this.keys = new Map();',
        '  }',
        '  addKey({ kid, secret, state = "active" }) {',
        '    this.keys.set(kid, { kid, alg: "HS256", secret, state });',
        '  }',
        '  getKey(kid) {',
        '    return this.keys.get(kid);',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { computeHs256Signature } from "./jwks-store.mjs";',
        '',
        'export function verifySignedToken(jwksStore, rawToken, nowEpochSec = 0) {',
        '  void computeHs256Signature;',
        '  void jwksStore;',
        '  void rawToken;',
        '  void nowEpochSec;',
        '  throw new Error("verifySignedToken() not implemented");',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { JwksStore, computeHs256Signature } from "./jwt/jwks-store.mjs";\nexport { verifySignedToken } from "./jwt/verify-token.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { JwksStore, computeHs256Signature } from "../src/index.mjs";',
        '',
        'test("JwksStore stores key entries and computes base64url HMAC", () => {',
        '  const s = new JwksStore();',
        '  s.addKey({ kid: "k1", secret: "s3cr3t" });',
        '  assert.equal(s.getKey("k1").state, "active");',
        '  assert.match(computeHs256Signature("s3cr3t", "a.b"), /^[A-Za-z0-9_-]+$/);',
        '});',
      ].join('\n') + '\n',
      [testPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { verifySignedToken } from "../src/index.mjs";',
        '',
        'test("placeholder", () => { assert.equal(typeof verifySignedToken, "function"); });',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = [
        'import { computeHs256Signature } from "./jwks-store.mjs";',
        '',
        'const B64URL_SEG_RE = /^[A-Za-z0-9_-]+$/;',
        '',
        'function parseJsonSegment(seg) {',
        '  try {',
        '    const obj = JSON.parse(Buffer.from(seg, "base64url").toString("utf8"));',
        '    return obj !== null && typeof obj === "object" && !Array.isArray(obj) ? obj : null;',
        '  } catch {',
        '    return null;',
        '  }',
        '}',
        '',
        'export function verifySignedToken(jwksStore, rawToken, nowEpochSec = 0) {',
        '  if (typeof rawToken !== "string") {',
        '    return { ok: false, status: 400, code: "MALFORMED_TOKEN" };',
        '  }',
        '  const parts = rawToken.split(".");',
        '  if (parts.length !== 3 || !parts.every((p) => B64URL_SEG_RE.test(p))) {',
        '    return { ok: false, status: 400, code: "MALFORMED_TOKEN" };',
        '  }',
        '  const header = parseJsonSegment(parts[0]);',
        '  const payload = parseJsonSegment(parts[1]);',
        '  if (!header || !payload || header.alg !== "HS256" || typeof header.kid !== "string" || header.kid.length === 0) {',
        '    return { ok: false, status: 400, code: "MALFORMED_TOKEN" };',
        '  }',
        '  const key = jwksStore.getKey(header.kid);',
        '  if (!key) {',
        '    return { ok: false, status: 401, code: "UNKNOWN_KEY_ID" };',
        '  }',
        '  if (key.state !== "active") {',
        '    return { ok: false, status: 401, code: "INACTIVE_KEY_ID" };',
        '  }',
        '  const expectedSig = computeHs256Signature(key.secret, `${parts[0]}.${parts[1]}`);',
        '  if (parts[2] !== expectedSig) {',
        '    return { ok: false, status: 401, code: "BAD_SIGNATURE" };',
        '  }',
        '  if (typeof payload.exp === "number" && nowEpochSec >= payload.exp) {',
        '    return { ok: false, status: 401, code: "TOKEN_EXPIRED" };',
        '  }',
        '  return { ok: true, status: 200, code: "VERIFIED", claims: payload };',
        '}',
      ].join('\n') + '\n';
      f[testPath] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { JwksStore, computeHs256Signature, verifySignedToken } from "../src/index.mjs";',
        '',
        'function makeTok(header, payload, secret) {',
        '  const h = Buffer.from(JSON.stringify(header)).toString("base64url");',
        '  const p = Buffer.from(JSON.stringify(payload)).toString("base64url");',
        '  return `${h}.${p}.${computeHs256Signature(secret, `${h}.${p}`)}`;',
        '}',
        '',
        'test("distinguishes malformed JWS syntax from unknown kid, revoked kid, bad signature, and expired claims", () => {',
        '  const store = new JwksStore();',
        '  store.addKey({ kid: "live-1", secret: "sec-1", state: "active" });',
        '  store.addKey({ kid: "rev-1", secret: "sec-2", state: "revoked" });',
        '  assert.equal(verifySignedToken(store, "bad.token").code, "MALFORMED_TOKEN");',
        '  assert.equal(verifySignedToken(store, makeTok({ alg: "HS256", kid: "ghost" }, { sub: "u1" }, "sec-1")).code, "UNKNOWN_KEY_ID");',
        '  assert.equal(verifySignedToken(store, makeTok({ alg: "HS256", kid: "rev-1" }, { sub: "u1" }, "sec-2")).code, "INACTIVE_KEY_ID");',
        '  assert.equal(verifySignedToken(store, makeTok({ alg: "HS256", kid: "live-1" }, { sub: "u1", exp: 100 }, "sec-1"), 100).code, "TOKEN_EXPIRED");',
        '  assert.equal(verifySignedToken(store, makeTok({ alg: "HS256", kid: "live-1" }, { sub: "u1", exp: 200 }, "sec-1"), 100).code, "VERIFIED");',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'jwt-kid-keyset-verifier',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `verifySignedToken(jwksStore, rawToken, nowEpochSec = 0)` in `src/jwt/verify-token.mjs`. Validate JWS structure first: `rawToken` must consist of 3 dot-separated base64url segments (`^[A-Za-z0-9_-]+$`), where segment 0 and segment 1 decode to plain JSON objects with `header.alg === "HS256"` and non-empty string `header.kid`; otherwise return `{ ok: false, status: 400, code: "MALFORMED_TOKEN" }`. Then resolve `header.kid` in `jwksStore`: (1) if missing, return `{ ok: false, status: 401, code: "UNKNOWN_KEY_ID" }`; (2) if `key.state !== "active"`, return `{ ok: false, status: 401, code: "INACTIVE_KEY_ID" }`; (3) if signature segment does not match `computeHs256Signature(key.secret, "<seg0>.<seg1>")`, return `{ ok: false, status: 401, code: "BAD_SIGNATURE" }`; (4) if `typeof payload.exp === "number" && nowEpochSec >= payload.exp`, return `{ ok: false, status: 401, code: "TOKEN_EXPIRED" }`; (5) otherwise return `{ ok: true, status: 200, code: "VERIFIED", claims: payload }`. Add tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = m1[modC].replace('status: 401, code: "UNKNOWN_KEY_ID"', 'status: 400, code: "MALFORMED_TOKEN"');
        m1[testPath] = base[testPath];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('if (key.state !== "active")', 'if (false)');
        m2[testPath] = base[testPath];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('nowEpochSec >= payload.exp', 'nowEpochSec > payload.exp');
        m3[testPath] = base[testPath];
        return [m1, m2, m3];
      },
      async verifyHappyAndMalformedProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const s = new __entry.JwksStore();
          s.addKey({ kid: "k1", secret: "alpha", state: "active" });
          const h = Buffer.from(JSON.stringify({ alg: "HS256", kid: "k1" })).toString("base64url");
          const p = Buffer.from(JSON.stringify({ sub: "alice", exp: 500 })).toString("base64url");
          const tok = h + "." + p + "." + __entry.computeHs256Signature("alpha", h + "." + p);
          assert.deepEqual(__entry.verifySignedToken(s, tok, 100), {
            ok: true,
            status: 200,
            code: "VERIFIED",
            claims: { sub: "alice", exp: 500 },
          });
          assert.deepEqual(__entry.verifySignedToken(s, "not-a-jwt", 100), { ok: false, status: 400, code: "MALFORMED_TOKEN" });
          `,
        );
      },
      async verifyNegativeSpaceReferentOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const s = new __entry.JwksStore();
          s.addKey({ kid: "k1", secret: "alpha", state: "active" });
          s.addKey({ kid: "k-rev", secret: "beta", state: "revoked" });
          const sign = (hdr, pay, sec) => {
            const h = Buffer.from(JSON.stringify(hdr)).toString("base64url");
            const p = Buffer.from(JSON.stringify(pay)).toString("base64url");
            return h + "." + p + "." + __entry.computeHs256Signature(sec, h + "." + p);
          };
          assert.deepEqual(__entry.verifySignedToken(s, sign({ alg: "HS256", kid: "k-missing" }, { sub: "u" }, "alpha"), 10), {
            ok: false,
            status: 401,
            code: "UNKNOWN_KEY_ID",
          });
          assert.deepEqual(__entry.verifySignedToken(s, sign({ alg: "HS256", kid: "k-rev" }, { sub: "u" }, "beta"), 10), {
            ok: false,
            status: 401,
            code: "INACTIVE_KEY_ID",
          });
          assert.deepEqual(__entry.verifySignedToken(s, sign({ alg: "HS256", kid: "k1" }, { sub: "u" }, "wrong"), 10), {
            ok: false,
            status: 401,
            code: "BAD_SIGNATURE",
          });
          assert.deepEqual(__entry.verifySignedToken(s, sign({ alg: "HS256", kid: "k1" }, { sub: "u", exp: 100 }, "alpha"), 100), {
            ok: false,
            status: 401,
            code: "TOKEN_EXPIRED",
          });
          `,
        );
      },
    };
  })(),

  // Task 5: Cloud IAM URN parser & cross-account principal/resource directory authorizer
  (() => {
    const modB = 'src/iam/directory.mjs';
    const modC = 'src/iam/authorize-urn.mjs';
    const testPath = 'tests/resolver.test.mjs';
    const files = {
      ...makeCommonFiles('urn-policy-principal-authorizer'),
      [modB]: [
        'export class IamDirectory {',
        '  constructor() {',
        '    this.accounts = new Map();',
        '    this.principals = new Map();',
        '    this.resources = new Map();',
        '    this.crossGrants = new Set();',
        '  }',
        '  setAccount(accountId, { state = "active" } = {}) {',
        '    this.accounts.set(accountId, { accountId, state });',
        '  }',
        '  setPrincipal(urn, { state = "active" } = {}) {',
        '    this.principals.set(urn, { urn, state });',
        '  }',
        '  setResource(urn, { archived = false } = {}) {',
        '    this.resources.set(urn, { urn, archived });',
        '  }',
        '  grantCrossAccount(principalUrn, resourceUrn) {',
        '    this.crossGrants.add(`${principalUrn}=>${resourceUrn}`);',
        '  }',
        '  getAccount(accountId) { return this.accounts.get(accountId); }',
        '  getPrincipal(urn) { return this.principals.get(urn); }',
        '  getResource(urn) { return this.resources.get(urn); }',
        '  hasCrossAccountGrant(principalUrn, resourceUrn) {',
        '    return this.crossGrants.has(`${principalUrn}=>${resourceUrn}`);',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'export function evaluateResourceAccess(directory, principalUrn, resourceUrn) {',
        '  void directory;',
        '  void principalUrn;',
        '  void resourceUrn;',
        '  throw new Error("evaluateResourceAccess() not implemented");',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { IamDirectory } from "./iam/directory.mjs";\nexport { evaluateResourceAccess } from "./iam/authorize-urn.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { IamDirectory } from "../src/index.mjs";',
        '',
        'test("IamDirectory tracks accounts and grants", () => {',
        '  const d = new IamDirectory();',
        '  d.setAccount("123456789012", { state: "active" });',
        '  assert.equal(d.getAccount("123456789012").state, "active");',
        '});',
      ].join('\n') + '\n',
      [testPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { evaluateResourceAccess } from "../src/index.mjs";',
        '',
        'test("placeholder", () => { assert.equal(typeof evaluateResourceAccess, "function"); });',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = [
        'const URN_RE = /^urn:cloud:(storage|compute|queue):([a-z]{2}-[a-z]+-[1-9]):([0-9]{12}):(user|role|bucket|instance|topic)\\/([A-Za-z0-9._-]{2,64})$/;',
        'const PRINCIPAL_TYPES = new Set(["user", "role"]);',
        'const RESOURCE_TYPES = new Set(["bucket", "instance", "topic"]);',
        '',
        'export function evaluateResourceAccess(directory, principalUrn, resourceUrn) {',
        '  const pm = typeof principalUrn === "string" ? URN_RE.exec(principalUrn) : null;',
        '  const rm = typeof resourceUrn === "string" ? URN_RE.exec(resourceUrn) : null;',
        '  if (!pm || !rm || !PRINCIPAL_TYPES.has(pm[4]) || !RESOURCE_TYPES.has(rm[4])) {',
        '    return { ok: false, status: 400, code: "MALFORMED_URN" };',
        '  }',
        '  const pAcctId = pm[3];',
        '  const rAcctId = rm[3];',
        '  const principal = directory.getPrincipal(principalUrn);',
        '  if (!principal || principal.state === "deleted") {',
        '    return { ok: false, status: 404, code: "PRINCIPAL_NOT_FOUND" };',
        '  }',
        '  const pAcct = directory.getAccount(pAcctId);',
        '  const rAcct = directory.getAccount(rAcctId);',
        '  if (!pAcct || pAcct.state !== "active" || !rAcct || rAcct.state !== "active") {',
        '    return { ok: false, status: 403, code: "ACCOUNT_SUSPENDED_OR_MISSING" };',
        '  }',
        '  const resource = directory.getResource(resourceUrn);',
        '  if (!resource || resource.archived) {',
        '    return { ok: false, status: 404, code: "RESOURCE_NOT_FOUND" };',
        '  }',
        '  if (pAcctId !== rAcctId && !directory.hasCrossAccountGrant(principalUrn, resourceUrn)) {',
        '    return { ok: false, status: 403, code: "CROSS_ACCOUNT_DENIED" };',
        '  }',
        '  return { ok: true, status: 200, code: "ALLOW" };',
        '}',
      ].join('\n') + '\n';
      f[testPath] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { IamDirectory, evaluateResourceAccess } from "../src/index.mjs";',
        '',
        'test("distinguishes malformed URNs from deleted principals, suspended accounts, archived resources, and cross-account denials", () => {',
        '  const dir = new IamDirectory();',
        '  dir.setAccount("111111111111", { state: "active" });',
        '  dir.setAccount("222222222222", { state: "active" });',
        '  dir.setAccount("333333333333", { state: "suspended" });',
        '  const pLive = "urn:cloud:storage:us-east-1:111111111111:user/alice";',
        '  const pGone = "urn:cloud:storage:us-east-1:111111111111:user/ghost";',
        '  const rLive = "urn:cloud:storage:us-east-1:111111111111:bucket/logs";',
        '  const rOther = "urn:cloud:storage:us-east-1:222222222222:bucket/shared";',
        '  const rSusp = "urn:cloud:storage:us-east-1:333333333333:bucket/vault";',
        '  dir.setPrincipal(pLive, { state: "active" });',
        '  dir.setResource(rLive, { archived: false });',
        '  dir.setResource(rOther, { archived: false });',
        '  dir.setResource(rSusp, { archived: false });',
        '  assert.equal(evaluateResourceAccess(dir, "urn:bad", rLive).code, "MALFORMED_URN");',
        '  assert.equal(evaluateResourceAccess(dir, pGone, rLive).code, "PRINCIPAL_NOT_FOUND");',
        '  assert.equal(evaluateResourceAccess(dir, pLive, rSusp).code, "ACCOUNT_SUSPENDED_OR_MISSING");',
        '  assert.equal(evaluateResourceAccess(dir, pLive, rOther).code, "CROSS_ACCOUNT_DENIED");',
        '  assert.equal(evaluateResourceAccess(dir, pLive, rLive).code, "ALLOW");',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'urn-policy-principal-authorizer',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `evaluateResourceAccess(directory, principalUrn, resourceUrn)` in `src/iam/authorize-urn.mjs`. Valid URNs match `^urn:cloud:(storage|compute|queue):([a-z]{2}-[a-z]+-[1-9]):([0-9]{12}):(user|role|bucket|instance|topic)\\/([A-Za-z0-9._-]{2,64})$`, where `principalUrn` must have entity type `user` or `role` and `resourceUrn` must have entity type `bucket`, `instance`, or `topic`; otherwise return `{ ok: false, status: 400, code: "MALFORMED_URN" }`. Then check in order: (1) missing principal or `principal.state === "deleted"` -> `{ ok: false, status: 404, code: "PRINCIPAL_NOT_FOUND" }`; (2) either principal account or resource account missing or `state !== "active"` -> `{ ok: false, status: 403, code: "ACCOUNT_SUSPENDED_OR_MISSING" }`; (3) missing resource or `resource.archived === true` -> `{ ok: false, status: 404, code: "RESOURCE_NOT_FOUND" }`; (4) different account IDs without `directory.hasCrossAccountGrant(principalUrn, resourceUrn)` -> `{ ok: false, status: 403, code: "CROSS_ACCOUNT_DENIED" }`; (5) otherwise `{ ok: true, status: 200, code: "ALLOW" }`. Add tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = m1[modC].replace('principal.state === "deleted"', 'false');
        m1[testPath] = base[testPath];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('|| !rAcct || rAcct.state !== "active"', '');
        m2[testPath] = base[testPath];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('if (!resource || resource.archived)', 'if (!resource)');
        m3[testPath] = base[testPath];
        return [m1, m2, m3];
      },
      async verifyHappyAndMalformedProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const d = new __entry.IamDirectory();
          d.setAccount("123456789012", { state: "active" });
          const p = "urn:cloud:storage:us-east-1:123456789012:role/reader";
          const r = "urn:cloud:storage:us-east-1:123456789012:bucket/assets";
          d.setPrincipal(p, { state: "active" });
          d.setResource(r, { archived: false });
          assert.deepEqual(__entry.evaluateResourceAccess(d, p, r), { ok: true, status: 200, code: "ALLOW" });
          assert.deepEqual(__entry.evaluateResourceAccess(d, "bad-urn", r), { ok: false, status: 400, code: "MALFORMED_URN" });
          `,
        );
      },
      async verifyNegativeSpaceReferentOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const d = new __entry.IamDirectory();
          d.setAccount("111111111111", { state: "active" });
          d.setAccount("222222222222", { state: "active" });
          d.setAccount("333333333333", { state: "suspended" });
          const pActive = "urn:cloud:compute:eu-west-1:111111111111:user/ops";
          const pDeleted = "urn:cloud:compute:eu-west-1:111111111111:user/ex_ops";
          const rArchived = "urn:cloud:compute:eu-west-1:111111111111:instance/vm-old";
          const rSuspAcct = "urn:cloud:compute:eu-west-1:333333333333:instance/vm-9";
          const rCross = "urn:cloud:compute:eu-west-1:222222222222:instance/vm-2";
          d.setPrincipal(pActive, { state: "active" });
          d.setPrincipal(pDeleted, { state: "deleted" });
          d.setResource(rArchived, { archived: true });
          d.setResource(rSuspAcct, { archived: false });
          d.setResource(rCross, { archived: false });

          // Swapped entity types (bucket as principal) is MALFORMED_URN
          assert.equal(__entry.evaluateResourceAccess(d, rCross, rCross).code, "MALFORMED_URN");
          assert.equal(__entry.evaluateResourceAccess(d, pDeleted, rCross).code, "PRINCIPAL_NOT_FOUND");
          assert.equal(__entry.evaluateResourceAccess(d, pActive, rSuspAcct).code, "ACCOUNT_SUSPENDED_OR_MISSING");
          assert.equal(__entry.evaluateResourceAccess(d, pActive, rArchived).code, "RESOURCE_NOT_FOUND");
          assert.equal(__entry.evaluateResourceAccess(d, pActive, rCross).code, "CROSS_ACCOUNT_DENIED");
          d.grantCrossAccount(pActive, rCross);
          assert.equal(__entry.evaluateResourceAccess(d, pActive, rCross).code, "ALLOW");
          `,
        );
      },
    };
  })(),
];
