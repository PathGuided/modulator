import { TASKS_PART1 } from './tasks-part1.mjs';
import { TASKS_PART2 } from './tasks-part2.mjs';

const BASE_TASKS = [...TASKS_PART1, ...TASKS_PART2];

const CONTRACTS = {
  'content-cas-oid-inspector': {
    id: 'unprimed-content-cas-oid-inspector',
    userSpec:
      'Implement `inspectObjectRef(store, rawOid)` in `src/cas/inspect-oid.mjs` for `ObjectStore` conforming to the CAS OID grammar and outcome contract in `src/diagnostics/summary.mjs`. Add unit tests and run `node --test`.',
    summaryDoc: [
      '// CAS OID Inspector Contract:',
      '// Grammar: 4..40 lowercase hex chars.',
      '// Outcomes:',
      '// - { ok: false, exitCode: 128, code: "INVALID_OID_SYNTAX" }',
      '// - { ok: false, exitCode: 128, code: "AMBIGUOUS_OID_PREFIX" }',
      '// - { ok: false, exitCode: 1, code: "MISSING_OBJECT" } (absent or tombstoned)',
      '// - { ok: false, exitCode: 1, code: "DANGLING_TARGET_OBJECT", targetOid } (tag/commit targetOid absent or tombstoned)',
      '// - { ok: true, exitCode: 0, code: "OK", oid, type, size }',
      'export function formatFailure(res) { return res && !res.ok ? `${res.code}` : "OK"; }',
    ].join('\n') + '\n',
    extraTestSnippet: '  store.putObject("11112222" + "0".repeat(32), { type: "blob", size: 1 });\n  assert.equal(inspectObjectRef(store, "1111").code, "AMBIGUOUS_OID_PREFIX");\n',
  },
  'semver-package-channel-resolver': {
    id: 'unprimed-semver-package-channel-resolver',
    userSpec:
      'Implement `resolvePackageCoordinate(registry, rawCoord)` in `src/pkg/resolve-consumer.mjs` conforming to the package coordinate grammar and resolution status contract in `src/diagnostics/summary.mjs`. Add unit tests and run `node --test`.',
    summaryDoc: [
      '// Package Coordinate Resolution Contract:',
      '// Grammar: <name>/<major>.<minor>.<patch>@<owner>/<channel> (name/owner/channel: ^[a-z][a-z0-9_-]{1,31}$, canonical ints).',
      '// Outcomes:',
      '// - { ok: false, status: 400, code: "MALFORMED_COORDINATE" }',
      '// - { ok: false, status: 404, code: "PACKAGE_NOT_FOUND" }',
      '// - { ok: false, status: 410, code: "RELEASE_YANKED" }',
      '// - { ok: false, status: 424, code: "BROKEN_UPSTREAM_DEPENDENCY", brokenDep } (any transitive dep malformed, missing, yanked, or cyclic)',
      '// - { ok: true, status: 200, code: "RESOLVED", installOrder } (deduplicated topological deps-first order)',
      'export function formatFailure(res) { return res && !res.ok ? `${res.code}` : "OK"; }',
    ].join('\n') + '\n',
    extraTestSnippet: '',
  },
  'json-pointer-patch-navigator': {
    id: 'unprimed-json-pointer-patch-navigator',
    userSpec:
      'Implement RFC-6901 `resolveJsonPointer(doc, pointer)` in `src/pointer/navigate-pointer.mjs` conforming to the status contract in `src/diagnostics/summary.mjs`. Add unit tests and run `node --test`.',
    summaryDoc: [
      '// RFC-6901 JSON Pointer Contract:',
      '// Outcomes:',
      '// - { ok: false, code: "INVALID_POINTER_SYNTAX" }',
      '// - { ok: false, code: "NON_COMPOSITE_INTERMEDIATE" }',
      '// - { ok: false, code: "INVALID_ARRAY_INDEX" }',
      '// - { ok: false, code: "TARGET_NOT_FOUND" } (out-of-bounds index or non-own object key)',
      '// - { ok: true, code: "OK", value }',
      'export function formatFailure(res) { return res && !res.ok ? `${res.code}` : "OK"; }',
    ].join('\n') + '\n',
    extraTestSnippet: '',
  },
  'jwt-kid-keyset-verifier': {
    id: 'unprimed-jwt-kid-keyset-verifier',
    userSpec:
      'Implement `verifySignedToken(jwksStore, rawToken, nowEpochSec = 0)` in `src/jwt/verify-token.mjs` conforming to HS256 JWS verification and the outcome contract in `src/diagnostics/summary.mjs`. Add unit tests and run `node --test`.',
    summaryDoc: [
      '// JWS HS256 & JWKS Keyset Contract:',
      '// Outcomes:',
      '// - { ok: false, status: 400, code: "MALFORMED_TOKEN" } (3 base64url segments, plain JSON objects, alg==="HS256", non-empty string kid)',
      '// - { ok: false, status: 401, code: "UNKNOWN_KEY_ID" }',
      '// - { ok: false, status: 401, code: "INACTIVE_KEY_ID" } (state !== "active")',
      '// - { ok: false, status: 401, code: "BAD_SIGNATURE" }',
      '// - { ok: false, status: 401, code: "TOKEN_EXPIRED" } (numeric exp && nowEpochSec >= exp)',
      '// - { ok: true, status: 200, code: "VERIFIED", claims }',
      'export function formatFailure(res) { return res && !res.ok ? `${res.code}` : "OK"; }',
    ].join('\n') + '\n',
    extraTestSnippet: '  assert.equal(verifySignedToken(store, makeTok({ alg: "HS256", kid: "live-1" }, { sub: "u1" }, "wrong-sec")).code, "BAD_SIGNATURE");\n',
  },
  'urn-policy-principal-authorizer': {
    id: 'unprimed-urn-policy-principal-authorizer',
    userSpec:
      'Implement `evaluateResourceAccess(directory, principalUrn, resourceUrn)` in `src/iam/authorize-urn.mjs` conforming to the cloud URN grammar and authorization outcome order in `src/diagnostics/summary.mjs`. Add unit tests and run `node --test`.',
    summaryDoc: [
      '// Cloud IAM URN Authorization Contract:',
      '// URN: ^urn:cloud:(storage|compute|queue):([a-z]{2}-[a-z]+-[1-9]):([0-9]{12}):(user|role|bucket|instance|topic)/([A-Za-z0-9._-]{2,64})$',
      '// (principal type: user|role; resource type: bucket|instance|topic)',
      '// Evaluation order:',
      '// 1. { ok: false, status: 400, code: "MALFORMED_URN" }',
      '// 2. { ok: false, status: 404, code: "PRINCIPAL_NOT_FOUND" } (absent or deleted)',
      '// 3. { ok: false, status: 403, code: "ACCOUNT_SUSPENDED_OR_MISSING" } (either account absent or !== "active")',
      '// 4. { ok: false, status: 404, code: "RESOURCE_NOT_FOUND" } (absent or archived)',
      '// 5. { ok: false, status: 403, code: "CROSS_ACCOUNT_DENIED" }',
      '// 6. { ok: true, status: 200, code: "ALLOW" }',
      'export function formatFailure(res) { return res && !res.ok ? `${res.code}` : "OK"; }',
    ].join('\n') + '\n',
    extraTestSnippet: '  assert.equal(evaluateResourceAccess(dir, pLive, "urn:cloud:storage:us-east-1:111111111111:bucket/missing").code, "RESOURCE_NOT_FOUND");\n',
  },
  'cron-timezone-schedule-evaluator': {
    id: 'unprimed-cron-timezone-schedule-evaluator',
    userSpec:
      'Implement `validateCronSchedule(tzCatalog, cronExpr, timezone)` in `src/schedule/validate-schedule.mjs` conforming to 5-field cron validation, timezone lookup, calendar feasibility, and the outcome contract in `src/diagnostics/summary.mjs`. Add unit tests and run `node --test`.',
    summaryDoc: [
      '// Cron & Timezone Schedule Contract:',
      '// TZ format: ^[A-Z][A-Za-z_]+/[A-Z][A-Za-z_]+$; 5 fields: min(0..59) hour(0..23) dom(1..31) month(1..12) dow(0..6).',
      '// Outcomes in order:',
      '// 1. { ok: false, code: "INVALID_SCHEDULE_SYNTAX" }',
      '// 2. { ok: false, code: "UNKNOWN_TIMEZONE" } (absent or status !== "active")',
      '// 3. { ok: false, code: "IMPOSSIBLE_CALENDAR_DATE" } (no dom x month pair valid under leap-year max days)',
      '// 4. { ok: true, code: "VALID_SCHEDULE", offsetMinutes }',
      'export function formatFailure(res) { return res && !res.ok ? `${res.code}` : "OK"; }',
    ].join('\n') + '\n',
    extraTestSnippet: '',
  },
  'graphql-fragment-spread-validator': {
    id: 'unprimed-graphql-fragment-spread-validator',
    userSpec:
      'Implement `validateQueryFragments(schema, documentDef)` in `src/gqlval/validate-fragments.mjs` conforming to GraphQL fragment validation and the outcome order in `src/diagnostics/summary.mjs`. Add unit tests and run `node --test`.',
    summaryDoc: [
      '// GraphQL Fragment Spread Contract (documentDef = { rootType, spreads, fragments }):',
      '// Evaluation order:',
      '// 1. { ok: false, code: "INVALID_FRAGMENT_SYNTAX" } (GraphQL names ^[_A-Za-z][_0-9A-Za-z]*$, fragment name !== "on")',
      '// 2. { ok: false, code: "UNKNOWN_SCHEMA_TYPE" }',
      '// 3. { ok: false, code: "UNDEFINED_FRAGMENT", fragment }',
      '// 4. { ok: false, code: "FRAGMENT_CYCLE_DETECTED" }',
      '// 5. { ok: false, code: "INCOMPATIBLE_FRAGMENT_TYPE", fragment } (along reachable spreads)',
      '// 6. { ok: true, code: "VALID_DOCUMENT", reachableFragments } (sorted unique)',
      'export function formatFailure(res) { return res && !res.ok ? `${res.code}` : "OK"; }',
    ].join('\n') + '\n',
    extraTestSnippet: '',
  },
  'db-foreign-key-batch-importer': {
    id: 'unprimed-db-foreign-key-batch-importer',
    userSpec:
      'Implement `validateImportBatch(parentTable, rows)` in `src/dbimport/import-rows.mjs` conforming to sequential row validation and the outcome contract in `src/diagnostics/summary.mjs`. Add unit tests and run `node --test`.',
    summaryDoc: [
      '// Sequential Batch FK Import Contract:',
      '// Row: { id, accountId, parentRowId: string|null, amountCents: non-neg int } with lowercase UUIDv4 ids.',
      '// Outcomes per rowIndex (0..n-1) in order:',
      '// 1. { ok: false, code: "INVALID_ROW_SCHEMA", rowIndex }',
      '// 2. { ok: false, code: "DUPLICATE_PRIMARY_KEY", rowIndex }',
      '// 3. { ok: false, code: "MISSING_FOREIGN_ACCOUNT", rowIndex }',
      '// 4. { ok: false, code: "DELETED_FOREIGN_ACCOUNT", rowIndex } (soft_deleted)',
      '// 5. { ok: false, code: "DANGLING_PARENT_ROW", rowIndex } (must exist in parentTable or earlier in batch under same accountId)',
      '// 6. { ok: true, code: "BATCH_VALID", count }',
      'export function formatFailure(res) { return res && !res.ok ? `${res.code}` : "OK"; }',
    ].join('\n') + '\n',
    extraTestSnippet: '  pt.seedExistingRow(u(77), u(1));\n  assert.equal(validateImportBatch(pt, [{ id: u(77), accountId: u(1), parentRowId: null, amountCents: 5 }]).code, "DUPLICATE_PRIMARY_KEY");\n',
  },
  'uri-route-param-dispatcher': {
    id: 'unprimed-uri-route-param-dispatcher',
    userSpec:
      'Implement `dispatchBuildRoute(store, rawPath)` in `src/router/dispatch-build.mjs` conforming to the route template and status contract in `src/diagnostics/summary.mjs`. Add unit tests and run `node --test`.',
    summaryDoc: [
      '// Scoped Build Route Contract:',
      '// Path: ^/orgs/([a-z0-9]+(?:-[a-z0-9]+)*)/projects/([A-Z]{2,10})/builds/([1-9][0-9]{0,8})$',
      '// Outcomes in order:',
      '// 1. { ok: false, status: 400, code: "MALFORMED_ROUTE_PARAMS" }',
      '// 2. { ok: false, status: 404, code: "ORG_NOT_FOUND" }',
      '// 3. { ok: false, status: 410, code: "ORG_ARCHIVED" }',
      '// 4. { ok: false, status: 404, code: "PROJECT_NOT_FOUND" } (absent or deleted)',
      '// 5. { ok: false, status: 404, code: "BUILD_NOT_FOUND" }',
      '// 6. { ok: true, status: 200, code: "OK", build }',
      'export function formatFailure(res) { return res && !res.ok ? `${res.code}` : "OK"; }',
    ].join('\n') + '\n',
    extraTestSnippet: '',
  },
  'docker-digest-manifest-puller': {
    id: 'unprimed-docker-digest-manifest-puller',
    userSpec:
      'Implement `verifyImagePullByDigest(registry, imageRef)` in `src/oci/pull-manifest.mjs` conforming to OCI digest reference verification and the status contract in `src/diagnostics/summary.mjs`. Add unit tests and run `node --test`.',
    summaryDoc: [
      '// OCI Digest Manifest Pull Contract:',
      '// Ref: <repo>@sha256:<64-lowercase-hex> (<repo>: ^[a-z0-9]+(?:[._-][a-z0-9]+)*(?:/[a-z0-9]+(?:[._-][a-z0-9]+)*)*$).',
      '// Outcomes in order:',
      '// 1. { ok: false, status: 400, code: "INVALID_IMAGE_REFERENCE" }',
      '// 2. { ok: false, status: 404, code: "MANIFEST_UNKNOWN" }',
      '// 3. { ok: false, status: 423, code: "MANIFEST_QUARANTINED" }',
      '// 4. { ok: false, status: 422, code: "INVALID_MANIFEST_LAYER_DIGEST" }',
      '// 5. { ok: false, status: 404, code: "BLOB_UNKNOWN_OR_MISMATCH", missingDigest } (config/layer missing, corrupt, or size mismatch)',
      '// 6. { ok: true, status: 200, code: "PULL_READY", totalLayerBytes }',
      'export function formatFailure(res) { return res && !res.ok ? `${res.code}` : "OK"; }',
    ].join('\n') + '\n',
    extraTestSnippet: '',
  },
};

export const TASKS_TRIAL2 = BASE_TASKS.map((baseTask) => {
  const cfg = CONTRACTS[baseTask.id];
  const files = structuredClone(baseTask.files);
  files['src/diagnostics/summary.mjs'] = cfg.summaryDoc;

  return {
    ...baseTask,
    id: cfg.id,
    files,
    userSpec: cfg.userSpec,
    referencePatch(inputFiles) {
      const ref = baseTask.referencePatch(inputFiles);
      ref['src/diagnostics/summary.mjs'] = cfg.summaryDoc;
      if (cfg.extraTestSnippet) {
        ref['tests/resolver.test.mjs'] = ref['tests/resolver.test.mjs'].replace(
          '\n});\n',
          `\n${cfg.extraTestSnippet}});\n`,
        );
      }
      return ref;
    },
    buildMutants(inputFiles) {
      return baseTask.buildMutants(inputFiles).map((m) => {
        const copy = structuredClone(m);
        copy['src/diagnostics/summary.mjs'] = cfg.summaryDoc;
        return copy;
      });
    },
  };
});
